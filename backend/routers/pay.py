"""Public invoice payment page (no sign-in): /pay/<token>.

The token is a long random string given only to the customer (in reminder emails and shared links).
The page shows what is due and how to pay: UPI (QR / app link), bank transfer, or online "Pay now" when the
business has online payments switched on. "I've paid" only notifies the business; it never marks anything
paid. Online payments are recorded only after Razorpay's signature and payment status are verified.
"""

from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Path

from lib import payments
from lib.db import db
from lib.razorpay import CHECKOUT_SCRIPT, GatewayError, gateway
from lib.receivables import balance_paise, today_ist
from lib.security import rate_limit
from models.payments import ClaimIn, ClaimOut, OrderOut, OrderVerifyIn, OrderVerifyOut, PayPageOut

router = APIRouter(prefix='/pay', tags=['pay'])
Token = Path(min_length=16, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')


@router.get('/{token}', response_model=PayPageOut)
async def pay_page(token: str = Token):
    await rate_limit(f'pay:view:{token}', 120, 60)
    return await payments.page_view(await payments.page_for(token))


@router.post('/{token}/claim', response_model=ClaimOut, status_code=201)
async def claim_payment(body: ClaimIn, token: str = Token):
    await rate_limit(f'pay:claim:{token}', 5, 3600)
    invoice = await payments.page_for(token)
    today = today_ist()
    if body.paid_on > today:
        raise HTTPException(400, 'The payment date cannot be in the future.')
    if body.paid_on < date.fromisoformat(invoice['issue_date']) - timedelta(days=60):
        raise HTTPException(400, 'That date is long before this invoice was issued. Please check it.')
    await payments.create_claim(invoice, amount_paise=body.amount_paise, method=body.method, reference=body.reference, paid_on=body.paid_on.isoformat(), note=body.note)
    org = await db.organizations.find_one({'id': invoice['org_id']}, {'_id': 0, 'name': 1}) or {'name': 'the business'}
    return ClaimOut(message=f"Thank you! We've let {org['name']} know. They'll confirm once they see the payment in their account.")


@router.post('/{token}/order', response_model=OrderOut)
async def create_order(token: str = Token):
    await rate_limit(f'pay:order:{token}', 10, 600)
    invoice = await payments.page_for(token)
    if balance_paise(invoice) <= 0:
        raise HTTPException(400, 'This invoice is already fully paid. Thank you!')
    if not await payments.online_ready(invoice['org_id']):
        raise HTTPException(409, 'Online payment is not available for this invoice. Please pay by UPI or bank transfer.')
    try:
        order = await payments.start_order(invoice)
    except GatewayError as exc:
        raise HTTPException(502, 'The payment provider could not start the payment. Please try again in a minute.') from exc
    org = await db.organizations.find_one({'id': invoice['org_id']}, {'_id': 0, 'name': 1}) or {'name': ''}
    return OrderOut(mode=payments.gateway_mode() or 'razorpay', key_id=order['key_id'], order_id=order['order_id'], amount_paise=order['amount_paise'],
                    business_name=org['name'], description=f'Invoice {invoice["number"]}', script_url=CHECKOUT_SCRIPT)


@router.post('/{token}/verify', response_model=OrderVerifyOut)
async def verify_payment(body: OrderVerifyIn, token: str = Token):
    await rate_limit(f'pay:verify:{token}', 20, 600)
    invoice = await payments.page_for(token)
    order = await db.online_orders.find_one({'order_id': body.razorpay_order_id, 'invoice_id': invoice['id']}, {'_id': 0})
    if not order:
        raise HTTPException(404, 'Payment not found for this invoice.')
    gw = gateway()
    if not gw.order_signature_valid(order['order_id'], body.razorpay_payment_id, body.razorpay_signature):
        raise HTTPException(400, 'We could not verify this payment. If money left your account, it will be matched automatically within a few minutes.')
    processing = OrderVerifyOut(status='processing', message="We're confirming your payment with the bank. This page will update in a few minutes; no need to pay again.")
    try:
        payment = await gw.fetch_payment(body.razorpay_payment_id)
        outcome = await payments.record_online(order, payment)
    except GatewayError:
        return processing
    if outcome in ('recorded', 'duplicate'):
        return OrderVerifyOut(status='paid', message='Payment received. Thank you! A confirmation has been recorded with the business.')
    return processing
