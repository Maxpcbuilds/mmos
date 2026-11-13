"""Getting paid: the invoice payment page, recording payments from every source, customers' "I've paid"
claims, online payments (Razorpay Route) and thank-you emails.

Money only enters the books in three ways:
  manual  — a finance member records it (Finance → Record payment)
  claim   — the customer says they paid (UPI / bank / cash) and a finance member confirms it
  online  — Razorpay confirms a captured payment for that exact invoice (signature-verified checkout,
            webhook or reconciliation), recorded automatically
A customer's claim alone never changes the books.
"""

import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

from lib import notify
from lib.audit import audit
from lib.billing import resolve
from lib.db import db
from lib.email import EMAIL_FROM_NAME
from lib.http_security import public_origin
from lib.payment_rules import mask_account, net_after_fees, upi_link
from lib.plans import has_feature
from lib.razorpay import GatewayError, gateway
from lib.receivables import balance_paise, format_inr, resolved_status, today_ist

logger = logging.getLogger(__name__)

FEE_CATEGORY = 'Bank & payment charges'
MAX_PENDING_CLAIMS = 3
RECONCILE_AFTER = timedelta(minutes=3)
RECONCILE_WINDOW = timedelta(hours=48)
MAX_TRANSFER_ATTEMPTS = 5
METHOD_WORDS = {'upi': 'UPI', 'bank_transfer': 'bank transfer', 'cash': 'cash'}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def pay_url(token: str) -> str:
    return f'{public_origin()}/pay/{token}'


def new_pay_token() -> str:
    return secrets.token_urlsafe(18)


async def ensure_pay_token(invoice: dict) -> str | None:
    """Sent invoices get one unguessable payment-page token; drafts never do."""
    if invoice.get('status') == 'draft':
        return None
    if invoice.get('pay_token'):
        return invoice['pay_token']
    await db.invoices.update_one({'id': invoice['id'], 'org_id': invoice['org_id'], 'pay_token': {'$exists': False}}, {'$set': {'pay_token': new_pay_token()}})
    row = await db.invoices.find_one({'id': invoice['id'], 'org_id': invoice['org_id']}, {'_id': 0, 'pay_token': 1})
    return (row or {}).get('pay_token')


# ---------- settings ----------

async def payment_settings(org_id: str) -> dict:
    return await db.payment_settings.find_one({'org_id': org_id}, {'_id': 0}) or {'org_id': org_id}


async def current_plan(org_id: str, now: datetime | None = None) -> str:
    return resolve(await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0}), now or utcnow())['plan']


async def online_account(org_id: str) -> dict | None:
    return await db.online_accounts.find_one({'org_id': org_id}, {'_id': 0})


def gateway_mode() -> str | None:
    gw = gateway()
    if not gw.route_enabled:
        return None
    return 'simulated' if getattr(gw, 'name', '') == 'simulated' else 'razorpay'


async def online_ready(org_id: str) -> bool:
    account = await online_account(org_id)
    return bool(gateway_mode() and account and account.get('status') == 'activated' and has_feature(await current_plan(org_id), 'online_payments'))


# ---------- recording payments ----------

async def apply_payment(org_id: str, invoice_id: str, *, amount_paise: int, method: str, received_on: str, note: str,
                        actor_user_id: str | None, source: str, extra: dict | None = None, session=None) -> tuple[dict, dict]:
    """Add one payment to an invoice. Guards against drafts, over-payment and concurrent writers."""
    invoice = await db.invoices.find_one({'id': invoice_id, 'org_id': org_id}, {'_id': 0}, session=session)
    if not invoice:
        raise HTTPException(404, 'Invoice not found')
    if invoice['status'] == 'draft':
        raise HTTPException(400, 'Mark the invoice as sent before recording a payment')
    remaining = balance_paise(invoice)
    if amount_paise < 1 or amount_paise > remaining:
        raise HTTPException(400, 'Payment cannot exceed the remaining balance')
    payment = {'id': str(uuid.uuid4()), 'amount_paise': amount_paise, 'method': method, 'received_on': received_on, 'note': note[:240], 'source': source, **(extra or {})}
    paid = invoice['paid_paise'] + amount_paise
    result = await db.invoices.update_one(
        {'id': invoice_id, 'org_id': org_id, 'paid_paise': invoice['paid_paise']},  # compare-and-set: no lost updates
        {'$set': {'paid_paise': paid, 'status': 'paid' if paid == invoice['total_paise'] else 'partial', 'updated_at': utcnow().isoformat()},
         '$push': {'payments': payment}},
        session=session,
    )
    if not result.modified_count:
        raise HTTPException(409, 'This invoice was updated at the same moment. Please try again.')
    action = {'manual': 'invoice.payment_recorded', 'claim': 'invoice.payment_confirmed', 'online': 'invoice.payment_online'}[source]
    await audit(org_id, actor_user_id, action, f'{invoice["number"]} · {amount_paise} paise', session=session)
    return {**invoice, 'paid_paise': paid, 'payments': [*invoice.get('payments', []), payment]}, payment


async def after_payment(org_id: str, invoice: dict, payment: dict, actor_user_id: str | None) -> None:
    """Side effects once a payment is safely stored. Failures here never undo the payment."""
    label = {'online': ' · paid online', 'claim': ' · confirmed'}.get(payment.get('source'), '')
    await notify.safe_notify_members(org_id, 'payments', 'Payment received', f'{format_inr(payment["amount_paise"])} · {invoice["customer_name"]} ({invoice["number"]}){label}',
                                     '/app/finance', exclude_user_id=actor_user_id)
    try:
        await queue_thank_you(org_id, invoice, payment)
    except Exception:  # noqa: BLE001 - a thank-you email must never break recording a payment
        logger.exception('Thank-you email could not be queued')


async def queue_thank_you(org_id: str, invoice: dict, payment: dict) -> str | None:
    from lib import automations as auto  # local import: automations imports this module
    job = (await auto.jobs_for(org_id)).get('payment_receipts') or {}
    if not job.get('enabled') or not auto.entitled(await current_plan(org_id), 'payment_receipts'):
        return None
    customer = await db.customers.find_one({'id': invoice['customer_id'], 'org_id': org_id}, {'_id': 0, 'email': 1, 'contact_person': 1}) or {}
    email = (customer.get('email') or '').lower()
    if not email or await notify.is_unsubscribed(org_id, 'payment_receipts', email):
        return None
    org = await db.organizations.find_one({'id': org_id}, {'_id': 0, 'id': 1, 'name': 1})
    token = await notify.subscription_token(org_id, 'payment_receipts', email)
    remaining = invoice['total_paise'] - invoice['paid_paise']
    pay_token = await ensure_pay_token({**invoice, 'org_id': org_id}) if remaining > 0 else None
    subject, html = await auto.render_thank_you(org, invoice, payment, customer, remaining, pay_token=pay_token, token=token)
    return await notify.enqueue_email(org_id, kind='payment_thanks', category='payment_receipts', automation='payment_receipts', to=email, subject=subject,
                                      html=html, dedupe_key=f'receipt:{payment["id"]}', from_name=f'{org["name"]} via {EMAIL_FROM_NAME}',
                                      meta={'invoice_id': invoice['id'], 'payment_id': payment['id'], 'number': invoice['number'], 'allow_paid': True})


# ---------- customer claims ("I've paid") ----------

async def create_claim(invoice: dict, *, amount_paise: int, method: str, reference: str, paid_on: str, note: str) -> dict:
    remaining = balance_paise(invoice)
    if remaining <= 0:
        raise HTTPException(400, 'This invoice is already fully paid. Thank you!')
    if amount_paise > remaining:
        raise HTTPException(400, f'The balance due is {format_inr(remaining)}. Enter the amount you paid, up to that.')
    pending = await db.payment_claims.count_documents({'org_id': invoice['org_id'], 'invoice_id': invoice['id'], 'status': 'pending'})
    if pending >= MAX_PENDING_CLAIMS:
        raise HTTPException(429, 'We already have your earlier messages for this invoice. The business will confirm them soon.')
    claim = {'id': str(uuid.uuid4()), 'org_id': invoice['org_id'], 'invoice_id': invoice['id'], 'number': invoice['number'], 'customer_name': invoice['customer_name'],
             'amount_paise': amount_paise, 'method': method, 'reference': reference, 'paid_on': paid_on, 'note': note, 'status': 'pending',
             'created_at': utcnow().isoformat(), 'decided_by': None, 'decided_at': None, 'payment_id': None}
    await db.payment_claims.insert_one(dict(claim))
    await audit(invoice['org_id'], None, 'payment.claimed', f'{invoice["number"]} · {amount_paise} paise · {method}')
    await notify.safe_notify_members(invoice['org_id'], 'claims', 'Customer says they paid', f'{invoice["customer_name"]} · {format_inr(amount_paise)} by '
                                     f'{METHOD_WORDS.get(method, method)} for {invoice["number"]}. Check your account, then confirm.', '/app/finance?tab=confirm')
    return claim


async def confirm_claim(org_id: str, claim_id: str, user: dict, *, amount_paise: int | None, received_on: str | None, session=None) -> tuple[dict, dict]:
    claim = await db.payment_claims.find_one({'id': claim_id, 'org_id': org_id}, {'_id': 0}, session=session)
    if not claim:
        raise HTTPException(404, 'Payment message not found')
    if claim['status'] != 'pending':
        raise HTTPException(409, 'This payment message was already handled')
    # Claim the message first (compare-and-set), so a double click can never book the payment twice.
    moved = await db.payment_claims.update_one({'id': claim_id, 'org_id': org_id, 'status': 'pending'},
                                               {'$set': {'status': 'confirmed', 'decided_by': user['id'], 'decided_at': utcnow().isoformat()}}, session=session)
    if not moved.modified_count:
        raise HTTPException(409, 'This payment message was already handled')
    reference = f' · ref {claim["reference"]}' if claim.get('reference') else ''
    try:
        invoice, payment = await apply_payment(org_id, claim['invoice_id'], amount_paise=amount_paise or claim['amount_paise'], method=claim['method'],
                                               received_on=received_on or claim['paid_on'], note=f'Customer reported{reference}', actor_user_id=user['id'],
                                               source='claim', extra={'claim_id': claim_id}, session=session)
    except HTTPException:
        await db.payment_claims.update_one({'id': claim_id, 'org_id': org_id}, {'$set': {'status': 'pending', 'decided_by': None, 'decided_at': None}}, session=session)
        raise
    await db.payment_claims.update_one({'id': claim_id, 'org_id': org_id}, {'$set': {'payment_id': payment['id']}}, session=session)
    return invoice, payment


async def reject_claim(org_id: str, claim_id: str, user: dict, reason: str) -> None:
    moved = await db.payment_claims.update_one({'id': claim_id, 'org_id': org_id, 'status': 'pending'},
                                               {'$set': {'status': 'rejected', 'reason': reason, 'decided_by': user['id'], 'decided_at': utcnow().isoformat()}})
    if not moved.modified_count:
        raise HTTPException(404, 'Payment message not found or already handled')
    await audit(org_id, user['id'], 'payment.claim_rejected', claim_id)


# ---------- online payments ----------

async def start_order(invoice: dict) -> dict:
    gw = gateway()
    amount = balance_paise(invoice)
    order = await gw.create_order(amount, receipt=invoice['number'], notes={'kind': 'invoice', 'org_id': invoice['org_id'], 'invoice_id': invoice['id'], 'number': invoice['number']})
    await db.online_orders.insert_one({'order_id': order['id'], 'org_id': invoice['org_id'], 'invoice_id': invoice['id'], 'amount_paise': amount,
                                       'status': 'created', 'created_at': utcnow(), 'payment_id': None})
    return {'order_id': order['id'], 'amount_paise': amount, 'key_id': gw.key_id}


async def record_online(order: dict, payment: dict) -> str:
    """Book a captured Razorpay payment for this order's invoice. Idempotent per payment id."""
    gw = gateway()
    if payment.get('order_id') != order['order_id']:
        return 'ignored'
    if payment.get('status') == 'authorized':
        payment = await gw.capture_payment(payment['id'], payment['amount'])
    if payment.get('status') != 'captured':
        return 'ignored'
    fee, tax = int(payment.get('fee') or 0), int(payment.get('tax') or 0)
    row = {'payment_id': payment['id'], 'org_id': order['org_id'], 'invoice_id': order['invoice_id'], 'order_id': order['order_id'], 'amount_paise': int(payment['amount']),
           'fee_paise': fee, 'tax_paise': tax, 'method': payment.get('method', ''), 'status': 'recording', 'transfer_status': 'pending', 'transfer_attempts': 0,
           'created_at': utcnow()}
    try:
        await db.online_payments.insert_one(dict(row))
    except DuplicateKeyError:
        return 'duplicate'

    invoice = await db.invoices.find_one({'id': order['invoice_id'], 'org_id': order['org_id']}, {'_id': 0})
    applied = min(row['amount_paise'], balance_paise(invoice)) if invoice else 0
    today = today_ist().isoformat()
    payment_row = None
    if applied > 0:
        invoice, payment_row = await apply_payment(order['org_id'], order['invoice_id'], amount_paise=applied, method='online', received_on=today,
                                                   note=f'Paid online ({payment.get("method") or "Razorpay"}) · {payment["id"]}', actor_user_id=None, source='online',
                                                   extra={'gateway_payment_id': payment['id']})
    if applied < row['amount_paise']:
        await notify.safe_notify_members(order['org_id'], 'system', 'Online payment above the balance',
                                         f'{format_inr(row["amount_paise"] - applied)} more than was due on {invoice["number"] if invoice else "an invoice"} was paid online. '
                                         'Refund it from Razorpay or keep it as an advance.', '/app/finance')
    if fee:
        timestamp = utcnow().isoformat()
        await db.expenses.insert_one({'id': str(uuid.uuid4()), 'org_id': order['org_id'], 'date': today, 'category': FEE_CATEGORY, 'vendor': 'Razorpay',
                                      'amount_paise': fee, 'gst_paise': tax, 'method': 'Auto-deducted',
                                      'note': f'Online payment fee for {invoice["number"] if invoice else order["invoice_id"]} ({payment["id"]})',
                                      'source': 'online', 'created_at': timestamp, 'updated_at': timestamp})
    await db.online_payments.update_one({'payment_id': payment['id']}, {'$set': {'status': 'recorded', 'applied_paise': applied}})
    await db.online_orders.update_one({'order_id': order['order_id']}, {'$set': {'status': 'paid', 'payment_id': payment['id']}})
    await settle(payment['id'])
    if payment_row:
        await after_payment(order['org_id'], invoice, payment_row, None)
    return 'recorded'


async def settle(payment_id: str) -> str:
    """Move the business's share (amount minus Razorpay's fee) to its linked account. Retried by reconcile()."""
    row = await db.online_payments.find_one({'payment_id': payment_id}, {'_id': 0})
    if not row or row.get('transfer_status') == 'created':
        return 'done'
    account = await online_account(row['org_id'])
    if not account or not account.get('account_id'):
        return 'no_account'
    try:
        transfer = await gateway().transfer(payment_id, account['account_id'], net_after_fees(row['amount_paise'], row['fee_paise']), {'invoice_id': row['invoice_id']})
        await db.online_payments.update_one({'payment_id': payment_id}, {'$set': {'transfer_status': 'created', 'transfer_id': transfer.get('id'), 'transfer_error': None}})
        return 'done'
    except GatewayError as exc:
        attempts = row.get('transfer_attempts', 0) + 1
        await db.online_payments.update_one({'payment_id': payment_id}, {'$set': {'transfer_status': 'failed', 'transfer_error': str(exc)[:200], 'transfer_attempts': attempts}})
        logger.error('Route transfer failed for %s (attempt %s)', payment_id, attempts)
        return 'failed'


async def reconcile(now: datetime | None = None, limit: int = 20) -> dict:
    """Safety net for closed browsers and missed webhooks: look up recent unpaid orders and retry failed transfers."""
    if not gateway_mode():
        return {}
    now = now or utcnow()
    counts: dict[str, int] = {}
    orders = await db.online_orders.find({'status': 'created', 'created_at': {'$gte': now - RECONCILE_WINDOW, '$lte': now - RECONCILE_AFTER}}, {'_id': 0}).to_list(limit)
    for order in orders:
        try:
            for payment in await gateway().order_payments(order['order_id']):
                outcome = await record_online(order, payment)
                counts[outcome] = counts.get(outcome, 0) + 1
        except GatewayError:
            counts['gateway_error'] = counts.get('gateway_error', 0) + 1
    for row in await db.online_payments.find({'transfer_status': 'failed', 'transfer_attempts': {'$lt': MAX_TRANSFER_ATTEMPTS}}, {'_id': 0, 'payment_id': 1}).to_list(limit):
        outcome = await settle(row['payment_id'])
        counts[f'transfer_{outcome}'] = counts.get(f'transfer_{outcome}', 0) + 1
    return counts


# ---------- the public payment page ----------

async def page_for(token: str) -> dict:
    invoice = await db.invoices.find_one({'pay_token': token}, {'_id': 0}) if token else None
    if not invoice or invoice['status'] == 'draft':
        raise HTTPException(404, 'This payment link is not valid.')
    if await db.organizations.find_one({'id': invoice['org_id'], 'suspension': {'$ne': None}}, {'_id': 1}):
        raise HTTPException(404, 'This payment page is unavailable right now. Please contact the business directly.')
    return invoice


async def page_view(invoice: dict) -> dict:
    org = await db.organizations.find_one({'id': invoice['org_id']}, {'_id': 0, 'name': 1, 'city': 1, 'gstin': 1}) or {}
    settings = await payment_settings(invoice['org_id'])
    remaining = balance_paise(invoice)
    status = resolved_status(invoice, today_ist())
    upi = None
    if settings.get('upi_id') and remaining > 0:
        payee = settings.get('payee_name') or org.get('name', '')
        upi = {'vpa': settings['upi_id'], 'payee_name': payee, 'link': upi_link(settings['upi_id'], payee, remaining, f'Invoice {invoice["number"]}')}
    bank = None
    if settings.get('show_bank') and settings.get('bank_account_number') and remaining > 0:
        bank = {'account_name': settings.get('bank_account_name', ''), 'account_number': settings['bank_account_number'], 'ifsc': settings.get('bank_ifsc', ''),
                'bank_name': settings.get('bank_name', '')}
    pending = await db.payment_claims.find_one({'org_id': invoice['org_id'], 'invoice_id': invoice['id'], 'status': 'pending'}, {'_id': 0, 'created_at': 1, 'amount_paise': 1},
                                               sort=[('created_at', -1)])
    online = await online_ready(invoice['org_id']) and remaining > 0
    return {
        'business': {'name': org.get('name', ''), 'city': org.get('city', ''), 'gstin': org.get('gstin')},
        'invoice': {'number': invoice['number'], 'customer_name': invoice['customer_name'], 'issue_date': invoice['issue_date'], 'due_date': invoice['due_date'],
                    'status': status, 'total_paise': invoice['total_paise'], 'paid_paise': invoice['paid_paise'], 'balance_paise': remaining,
                    'lines': [{'description': line['description'], 'qty': line['qty'], 'amount_paise': line['taxable_paise'] + line.get('tax_paise', 0)} for line in invoice['lines']],
                    'last_paid_on': max((p['received_on'] for p in invoice.get('payments') or []), default=None)},
        'upi': upi, 'bank': bank, 'online': online, 'online_mode': gateway_mode() if online else None,
        'claim_pending': bool(pending), 'claim_amount_paise': pending['amount_paise'] if pending else None,
        'how_to_pay_missing': not (upi or bank or online) and remaining > 0,
    }


def describe_account(account: dict | None) -> dict:
    if not account:
        return {'status': 'not_started'}
    return {'status': account.get('status', 'requested'), 'account_masked': mask_account(account.get('bank_last4', '')),
            'requested_at': account.get('requested_at'), 'activated_at': account.get('activated_at'), 'error': account.get('error'),
            'legal_business_name': account.get('legal_business_name')}

