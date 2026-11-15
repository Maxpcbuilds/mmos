"""Bills MAXIMUMOS issues to subscribers for each subscription charge and refund (rules in lib/bill_rules.py).

Seller details come from the server environment, never from the browser:
  PLATFORM_LEGAL_NAME  legal name on bills (default MAXIMUMLABS, the maker of MAXIMUMOS; lib/legal.py)
  PLATFORM_GSTIN       when set, bills are GST tax invoices / credit notes; otherwise payment / refund receipts
  PLATFORM_ADDRESS     registered address printed on bills
  PLATFORM_STATE_CODE  2-digit GST state code (defaults to the GSTIN's first two digits)
  PLATFORM_SAC         service accounting code printed on tax invoices (default 998314; confirm with your CA)

Each bill is issued once per Razorpay payment or refund (unique `source_key`) and also books the
charge as an expense in the business's own books (category "Software", source "online"), so the
subscription shows up in the owner's P&L and GST input without typing anything.
"""

import logging
import os
import uuid
from datetime import date, datetime, timedelta, timezone

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from lib import bill_rules, legal, notify
from lib import email_templates
from lib.db import db, transaction
from lib.email import EMAIL_FROM_NAME
from lib.http_security import public_origin
from lib.payment_rules import STATE_NAMES
from lib.plans import plan as plan_info
from lib.receivables import format_date, format_inr

logger = logging.getLogger(__name__)
IST_OFFSET_HOURS = 5.5
EXPENSE_CATEGORY = 'Software'
DEFAULT_SAC = '998314'
BILL_PROJECTION = {'_id': 0, 'org_id': 0}


def seller(env=os.environ) -> dict:
    gstin = (env.get('PLATFORM_GSTIN') or '').strip().upper()
    state = (env.get('PLATFORM_STATE_CODE') or gstin[:2] or '').strip()
    return {
        'legal_name': (env.get('PLATFORM_LEGAL_NAME') or '').strip() or legal.DEFAULT_LEGAL_NAME, 'gstin': gstin or None,
        'address': (env.get('PLATFORM_ADDRESS') or '').strip(), 'state_code': state, 'state_name': STATE_NAMES.get(state, ''),
        'sac': (env.get('PLATFORM_SAC') or DEFAULT_SAC).strip(),
    }


def ist_date(moment: datetime) -> date:
    return (moment.astimezone(timezone.utc) + timedelta(hours=IST_OFFSET_HOURS)).date()


def bill_url(bill_id: str) -> str:
    return f'{public_origin()}/app/bills/{bill_id}'


def period_text(start: str | None, end: str | None) -> str:
    return f'{format_date(start)} to {format_date(end)}' if start and end else 'this month'


async def _buyer(org_id: str, *, session=None) -> dict:
    org = await db.organizations.find_one({'id': org_id}, {'_id': 0}, session=session) or {}
    owner = await db.memberships.find_one({'org_id': org_id, 'role': 'owner'}, {'_id': 0, 'user_id': 1}, session=session)
    user = await db.users.find_one({'id': owner['user_id']}, {'_id': 0, 'email': 1}, session=session) if owner else None
    state = org.get('state_code') or (org.get('gstin') or '')[:2]
    address = ', '.join(part for part in (org.get('address', ''), org.get('city', '')) if part)
    return {'name': org.get('legal_name') or org.get('name', ''), 'trade_name': org.get('name', ''), 'gstin': org.get('gstin') or None,
            'address': address, 'state_code': state, 'state_name': STATE_NAMES.get(state, ''), 'email': (user or {}).get('email', '')}


async def _next_number(kind: str, tax_invoice: bool, fy: str, *, session=None) -> str:
    counter = await db.platform_counters.find_one_and_update(
        {'series': bill_rules.series(kind, tax_invoice), 'fy': fy}, {'$inc': {'sequence': 1}},
        upsert=True, return_document=ReturnDocument.AFTER, session=session)
    return bill_rules.bill_number(kind, tax_invoice, fy, counter['sequence'])


async def find(org_id: str, bill_id: str) -> dict | None:
    return await db.platform_bills.find_one({'id': bill_id, 'org_id': org_id}, BILL_PROJECTION)


async def list_for(org_id: str) -> list[dict]:
    return await db.platform_bills.find({'org_id': org_id}, BILL_PROJECTION).sort('issued_at', -1).to_list(200)


async def issue_charge_bill(org_id: str, *, payment_id: str, amount_paise: int, plan_key: str, period_start: str | None,
                            period_end: str | None, paid_at: datetime) -> dict:
    """The bill for one subscription charge, created once per payment (later calls return the same bill)."""
    source_key = f'charge:{payment_id}'
    existing = await db.platform_bills.find_one({'source_key': source_key}, {'_id': 0})
    if existing:
        return existing
    sell = seller()
    tax_invoice = bool(sell['gstin'])
    issue_day = ist_date(paid_at)
    fy = bill_rules.financial_year(issue_day)
    plan_name = plan_info(plan_key)['name']

    async def create(session):
        buyer = await _buyer(org_id, session=session)
        lines = bill_rules.tax_lines(amount_paise, registered=tax_invoice, seller_state=sell['state_code'], buyer_state=buyer['state_code'])
        number = await _next_number('invoice', tax_invoice, fy, session=session)
        tax = lines['cgst_paise'] + lines['sgst_paise'] + lines['igst_paise']
        now = datetime.now(timezone.utc).isoformat()
        bill = {
            'id': str(uuid.uuid4()), 'org_id': org_id, 'source_key': source_key, 'kind': 'invoice', 'tax_invoice': tax_invoice,
            'title': bill_rules.title('invoice', tax_invoice), 'number': number, 'fy': fy, 'issue_date': issue_day.isoformat(), 'issued_at': now,
            'payment_id': payment_id, 'refund_id': None, 'original_bill_id': None, 'original_number': None,
            'plan': plan_key, 'plan_name': plan_name, 'period_start': period_start, 'period_end': period_end,
            'description': f'MAXIMUMOS {plan_name} plan subscription · {period_text(period_start, period_end)}',
            'sac': sell['sac'] if tax_invoice else None, 'seller': sell, 'buyer': buyer, 'total_paise': amount_paise, **lines,
            'amount_words': bill_rules.amount_in_words(amount_paise), 'expense_id': None, 'created_at': now,
        }
        expense_id = str(uuid.uuid4())
        bill['expense_id'] = expense_id
        await db.platform_bills.insert_one(dict(bill), session=session)
        await db.expenses.insert_one({
            'id': expense_id, 'org_id': org_id, 'date': issue_day.isoformat(), 'category': EXPENSE_CATEGORY, 'vendor': sell['legal_name'][:120],
            # Input tax credit is only claimable when the bill is a tax invoice that carries the business's GSTIN.
            'amount_paise': amount_paise, 'gst_paise': tax if tax_invoice and buyer['gstin'] else 0, 'method': 'Auto-deducted',
            'note': f'{bill["title"]} {number} · {plan_name} plan'[:240], 'source': 'online', 'created_at': now, 'updated_at': now,
        }, session=session)
        return bill

    try:
        bill = await transaction(create)
    except DuplicateKeyError:  # a concurrent webhook / reconcile already issued it
        return await db.platform_bills.find_one({'source_key': source_key}, {'_id': 0})
    await _tell_owner(org_id, bill, 'bill')
    return bill


async def issue_refund_note(org_id: str, *, refund_id: str, amount_paise: int, original: dict | None, reason: str, at: datetime) -> dict:
    """Credit note (or refund receipt) for a refund; also lowers the auto-booked subscription expense."""
    source_key = f'refund:{refund_id}'
    existing = await db.platform_bills.find_one({'source_key': source_key}, {'_id': 0})
    if existing:
        return existing
    sell = original['seller'] if original else seller()
    tax_invoice = bool(original['tax_invoice']) if original else bool(sell['gstin'])
    issue_day = ist_date(at)
    fy = bill_rules.financial_year(issue_day)

    async def create(session):
        buyer = original['buyer'] if original else await _buyer(org_id, session=session)
        lines = bill_rules.proportional_tax(original, amount_paise) if original else bill_rules.tax_lines(
            amount_paise, registered=tax_invoice, seller_state=sell['state_code'], buyer_state=buyer['state_code'])
        number = await _next_number('credit_note', tax_invoice, fy, session=session)
        now = datetime.now(timezone.utc).isoformat()
        note = {
            'id': str(uuid.uuid4()), 'org_id': org_id, 'source_key': source_key, 'kind': 'credit_note', 'tax_invoice': tax_invoice,
            'title': bill_rules.title('credit_note', tax_invoice), 'number': number, 'fy': fy, 'issue_date': issue_day.isoformat(), 'issued_at': now,
            'payment_id': original['payment_id'] if original else None, 'refund_id': refund_id,
            'original_bill_id': original['id'] if original else None, 'original_number': original['number'] if original else None,
            'plan': original['plan'] if original else None, 'plan_name': original['plan_name'] if original else None,
            'period_start': None, 'period_end': None, 'description': reason[:200], 'sac': sell['sac'] if tax_invoice else None,
            'seller': sell, 'buyer': buyer, 'total_paise': amount_paise, **lines, 'amount_words': bill_rules.amount_in_words(amount_paise),
            'expense_id': original.get('expense_id') if original else None, 'created_at': now,
        }
        await db.platform_bills.insert_one(dict(note), session=session)
        if original and original.get('expense_id'):
            expense = await db.expenses.find_one({'id': original['expense_id'], 'org_id': org_id}, {'_id': 0}, session=session)
            if expense:
                left = expense['amount_paise'] - amount_paise
                tax = lines['cgst_paise'] + lines['sgst_paise'] + lines['igst_paise']
                if left <= 0:
                    await db.expenses.delete_one({'id': expense['id'], 'org_id': org_id}, session=session)
                else:
                    await db.expenses.update_one({'id': expense['id'], 'org_id': org_id}, {'$set': {
                        'amount_paise': left, 'gst_paise': max(0, min(left, expense['gst_paise'] - (tax if expense['gst_paise'] else 0))),
                        'note': f'{expense["note"]} · less refund {number}'[:240], 'updated_at': now}}, session=session)
        return note

    try:
        note = await transaction(create)
    except DuplicateKeyError:
        return await db.platform_bills.find_one({'source_key': source_key}, {'_id': 0})
    await _tell_owner(org_id, note, 'refund', reason=reason)
    return note


async def _tell_owner(org_id: str, bill: dict, what: str, *, reason: str = '') -> None:
    """Email + bell notice to the owner. Never fails the caller: the bill already exists."""
    try:
        org = await db.organizations.find_one({'id': org_id}, {'_id': 0, 'name': 1}) or {}
        amount = format_inr(bill['total_paise'])
        link = f'/app/bills/{bill["id"]}'
        for owner in await notify.recipients(org_id, 'billing'):
            first = (owner['name'] or 'there').split(' ')[0]
            if what == 'bill':
                subject, html = email_templates.subscription_bill(name=first, business=org.get('name', ''), title=bill['title'], number=bill['number'], amount=amount,
                                                                  plan_name=bill['plan_name'], period=period_text(bill['period_start'], bill['period_end']),
                                                                  bill_url=bill_url(bill['id']), platform=EMAIL_FROM_NAME)
            else:
                subject, html = email_templates.subscription_refund(name=first, business=org.get('name', ''), amount=amount, reason=reason, number=bill['number'],
                                                                    bill_url=bill_url(bill['id']), platform=EMAIL_FROM_NAME)
            await notify.enqueue_email(org_id, kind=f'subscription_{what}', category='billing', to=owner['email'], user_id=owner['user_id'],
                                       subject=subject, html=html, dedupe_key=f'{bill["source_key"]}:{owner["user_id"]}')
        title = f'{bill["title"]} {bill["number"]}' if what == 'bill' else f'Refund of {amount}'
        detail = f'{amount} · {bill["plan_name"]} plan · added to your expenses' if what == 'bill' else f'{reason} {bill["title"]} {bill["number"]}.'
        await notify.notify_members(org_id, 'billing', title, detail, link, dedupe=bill['source_key'])
    except Exception:  # noqa: BLE001 - notification problems must not undo a bill
        logger.exception('Bill notification failed')
