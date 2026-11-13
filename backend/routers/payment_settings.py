"""Settings → Get paid: the business's UPI ID and bank details for the payment page, and online payments
(Razorpay Route linked account). Owners and admins edit the UPI / bank details; only the owner signs the
business up for online payments. Full bank numbers for online payouts are sent to Razorpay, not stored here.
"""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException

from lib import payments
from lib.audit import audit
from lib.db import db
from lib.payment_rules import STATE_NAMES
from lib.plans import has_feature, minimum_plan, plan as plan_info
from lib.razorpay import GatewayError, gateway
from lib.tenancy import manage_billing, manage_business, require_roles
from models.payments import OnlineOut, OnlineSignupIn, PaymentSettingsIn, PaymentSettingsOut

router = APIRouter(prefix='/payments', tags=['payments'])
view_payment_settings = require_roles('owner', 'admin', 'accountant')
STATUS_RECHECK = timedelta(minutes=10)
SETTING_FIELDS = ('upi_id', 'payee_name', 'show_bank', 'bank_account_name', 'bank_account_number', 'bank_ifsc', 'bank_name')


async def _refresh_status(account: dict) -> dict:
    """Ask Razorpay how verification is going, at most every 10 minutes."""
    if account.get('status') in ('activated', 'failed') or not account.get('product_id'):
        return account
    checked = account.get('checked_at')
    now = datetime.now(timezone.utc)
    if checked and now - datetime.fromisoformat(checked) < STATUS_RECHECK:
        return account
    try:
        status = await gateway().route_status(account['account_id'], account['product_id'])
    except GatewayError:
        return account
    update = {'status': status, 'checked_at': now.isoformat()}
    if status == 'activated':
        update['activated_at'] = now.isoformat()
    await db.online_accounts.update_one({'org_id': account['org_id']}, {'$set': update})
    return {**account, **update}


async def _online(org_id: str) -> OnlineOut:
    plan_key = await payments.current_plan(org_id)
    account = await payments.online_account(org_id)
    if account:
        account = await _refresh_status(account)
    described = payments.describe_account(account)
    return OnlineOut(available=payments.gateway_mode() is not None, mode=payments.gateway_mode(), entitled=has_feature(plan_key, 'online_payments'),
                     required_plan=plan_info(minimum_plan('online_payments'))['name'], **described)


async def _out(user: dict) -> PaymentSettingsOut:
    stored = await payments.payment_settings(user['org_id'])
    return PaymentSettingsOut(**{k: stored[k] for k in SETTING_FIELDS if k in stored}, can_edit=user['role'] in ('owner', 'admin'),
                              can_manage_online=user['role'] == 'owner', online=await _online(user['org_id']))


@router.get('/settings', response_model=PaymentSettingsOut)
async def get_settings(user: dict = Depends(view_payment_settings)):
    return await _out(user)


@router.put('/settings', response_model=PaymentSettingsOut)
async def put_settings(body: PaymentSettingsIn, user: dict = Depends(manage_business)):
    now = datetime.now(timezone.utc).isoformat()
    await db.payment_settings.update_one({'org_id': user['org_id']}, {'$set': {**body.model_dump(), 'updated_by': user['id'], 'updated_at': now}}, upsert=True)
    await audit(user['org_id'], user['id'], 'payments.settings_updated', f'UPI {"set" if body.upi_id else "none"} · bank {"shown" if body.show_bank else "hidden"}')
    return await _out(user)


@router.post('/online', response_model=PaymentSettingsOut, status_code=201)
async def sign_up_online(body: OnlineSignupIn, user: dict = Depends(manage_billing)):
    if payments.gateway_mode() is None:
        raise HTTPException(503, "Online payments aren't switched on for MAXIMUMOS yet. UPI and bank transfer work today.")
    if not has_feature(await payments.current_plan(user['org_id']), 'online_payments'):
        raise HTTPException(403, f'Online payments need the {plan_info(minimum_plan("online_payments"))["name"]} plan or higher.')
    existing = await payments.online_account(user['org_id'])
    if existing and existing.get('status') not in ('failed',):
        raise HTTPException(409, 'Online payments are already set up or being verified for this business.')
    if body.state_code not in STATE_NAMES:
        raise HTTPException(422, 'Choose a valid state')
    org = await db.organizations.find_one({'id': user['org_id']}, {'_id': 0, 'business_type': 1})
    now = datetime.now(timezone.utc).isoformat()
    record = {'org_id': user['org_id'], 'provider': 'razorpay_route', 'legal_business_name': body.legal_business_name,
              'bank_last4': body.account_number[-4:], 'requested_at': now, 'requested_by': user['id'], 'checked_at': now}
    try:
        result = await gateway().onboard_linked_account({
            **body.model_dump(exclude={'accept_terms', 'state_code'}), 'state': STATE_NAMES[body.state_code],
            'business_category': (org or {}).get('business_type') or 'other', 'reference_id': user['org_id'],
        })
    except GatewayError as exc:
        await db.online_accounts.update_one({'org_id': user['org_id']}, {'$set': {**record, 'status': 'failed', 'error': str(exc)[:200]}}, upsert=True)
        await audit(user['org_id'], user['id'], 'payments.online_failed', str(exc)[:120])
        raise HTTPException(502, f'Razorpay could not set this up: {exc}') from exc
    status = result['activation_status']
    await db.online_accounts.update_one({'org_id': user['org_id']}, {'$set': {
        **record, 'status': status, 'error': None, 'account_id': result['account_id'], 'stakeholder_id': result.get('stakeholder_id'),
        'product_id': result['product_id'], 'activated_at': now if status == 'activated' else None}}, upsert=True)
    await audit(user['org_id'], user['id'], 'payments.online_requested', f'{result["account_id"]} · {status}')
    return await _out(user)
