"""Plans, the 14-day trial, autopay (Razorpay Subscriptions) and verified payment webhooks.

Only the owner manages billing. Payment state changes only through a verified checkout signature
(mandate authorised) or a signature-verified webhook (charged, failed, cancelled) — never from
anything the browser claims. Webhooks are exempt from CSRF in lib/http_security.py because they
are authenticated by HMAC instead.
"""

import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pymongo.errors import DuplicateKeyError

from lib import payments, razorpay
from lib.audit import audit
from lib.billing import history_entry, resolve, trial_blocker, trial_document, webhook_update
from lib.db import db, transaction
from lib.plans import PAID_PLANS, TRIAL_DAYS, TRIAL_PLAN, catalog, plan, price_with_gst_paise
from lib.receivables import format_date, format_inr
from lib.security import digest, get_current_user
from lib.tenancy import manage_billing
from models.billing import CatalogOut, CheckoutIn, CheckoutOut, CheckoutVerifyIn, SubscriptionOut

router = APIRouter(prefix='/billing', tags=['billing'])
HISTORY_LIMIT = 50
MAX_WEBHOOK_BYTES = 1_000_000


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _push_history(entry: dict) -> dict:
    return {'history': {'$each': [entry], '$slice': -HISTORY_LIMIT}}


async def _subscription(org_id: str, session=None) -> dict:
    sub = await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0}, session=session)
    if not sub:  # every org gets one at registration; repair defensively for legacy data
        sub = {'org_id': org_id, 'plan': 'free', 'status': 'active', 'currency': 'INR', 'gateway': None, 'current_period_end': None, 'cancel_at_period_end': False}
        await db.subscriptions.update_one({'org_id': org_id}, {'$setOnInsert': sub}, upsert=True, session=session)
    return sub


async def _user_already_trialled(user_id: str, org_id: str) -> bool:
    return bool(await db.subscriptions.find_one({'trial.started_by': user_id, 'org_id': {'$ne': org_id}}, {'_id': 1}))


async def subscription_out(user: dict) -> dict:
    sub = await _subscription(user['org_id'])
    now = _now()
    state = resolve(sub, now)
    gw = razorpay.gateway()
    is_owner = user['role'] == 'owner'
    blocker = trial_blocker(sub, now, await _user_already_trialled(user['id'], user['org_id'])) if is_owner else 'Only the business owner can start a trial.'
    current = plan(state['plan'])
    charge_plan = state['autopay_plan'] if state['next_charge_at'] and state['autopay_plan'] else (state['plan'] if state['phase'] == 'active' else None)
    return {
        **state, 'plan_name': current['name'], 'limits': current['limits'], 'can_manage': is_owner,
        'can_start_trial': is_owner and blocker is None, 'trial_blocker': blocker,
        'next_charge_paise': price_with_gst_paise(plan(charge_plan)['price_inr']) if charge_plan and state['next_charge_at'] else None,
        'gateway': {'configured': gw.configured, 'plans_available': [p for p in PAID_PLANS if gw.plan_available(p)]},
        'history': list(reversed(sub.get('history') or []))[:10] if is_owner else [],
    }


@router.get('/plans', response_model=CatalogOut)
async def plans():
    """Public: the same catalog drives Landing, Register and Settings."""
    return catalog()


@router.get('/subscription', response_model=SubscriptionOut)
async def get_subscription(user: dict = Depends(get_current_user)):
    return await subscription_out(user)


@router.post('/trial', response_model=SubscriptionOut, status_code=201)
async def start_trial(user: dict = Depends(manage_billing)):
    now = _now()
    sub = await _subscription(user['org_id'])
    blocker = trial_blocker(sub, now, await _user_already_trialled(user['id'], user['org_id']))
    if blocker:
        raise HTTPException(409, blocker)
    trial = trial_document(user['id'], now)

    async def start(session):
        result = await db.subscriptions.update_one(
            {'org_id': user['org_id'], 'trial': {'$exists': False}},
            {'$set': {'status': 'trialing', 'trial': trial}, '$push': _push_history(history_entry('trial.started', f'{TRIAL_DAYS}-day {plan(TRIAL_PLAN)["name"]} trial', at=now))},
            session=session,
        )
        if not result.modified_count:
            raise HTTPException(409, 'This business has already used its free trial.')
        await audit(user['org_id'], user['id'], 'billing.trial_started', f'{plan(TRIAL_PLAN)["name"]} until {format_date(trial["ends_at"])}', session=session)

    await transaction(start)
    return await subscription_out(user)


@router.post('/checkout', response_model=CheckoutOut)
async def checkout(body: CheckoutIn, user: dict = Depends(manage_billing)):
    gw = razorpay.gateway()
    if not gw.configured:
        raise HTTPException(503, "Online payments aren't set up yet. Your current plan and trial keep working.")
    if not gw.plan_available(body.plan):
        raise HTTPException(503, f"The {plan(body.plan)['name']} plan isn't available for online payment yet.")
    now = _now()
    sub = await _subscription(user['org_id'])
    state = resolve(sub, now)
    if state['phase'] in ('active', 'past_due', 'cancelled'):
        raise HTTPException(409, 'You already have a paid plan. Plan changes are handled by support for now.')
    if state['phase'] == 'activating':
        raise HTTPException(409, "Your last payment is still being confirmed. Please check back in a few minutes.")
    if state['autopay_status'] == 'authorized' and state['phase'] in ('trial', 'trial_converting') and state['autopay_plan'] == body.plan:
        raise HTTPException(409, 'Autopay is already set up for this plan.')

    deferred = state['phase'] == 'trial' and body.plan == state['trial_plan']
    start_at = int(datetime.fromisoformat(state['trial_ends_at']).timestamp()) if deferred else None
    try:
        created = await gw.create_subscription(body.plan, start_at=start_at, expire_by=int((now + timedelta(hours=24)).timestamp()), notes={'org_id': user['org_id'], 'plan': body.plan})
    except razorpay.GatewayError as exc:
        raise HTTPException(502, "Couldn't start checkout with the payment provider. Please try again.") from exc
    autopay = {'status': 'pending', 'plan': body.plan, 'gateway': gw.name, 'gateway_subscription_id': created['id'], 'created_at': now.isoformat(),
               'start_at': state['trial_ends_at'] if deferred else None}
    await db.subscriptions.update_one({'org_id': user['org_id']}, {'$set': {'autopay': autopay}, '$push': _push_history(history_entry('autopay.checkout_started', plan(body.plan)['name'], at=now))})
    amount = price_with_gst_paise(plan(body.plan)['price_inr'])
    when = f', first charge on {format_date(state["trial_ends_at"])}' if deferred else ''
    return {
        'mode': gw.name, 'key_id': gw.key_id, 'subscription_id': created['id'], 'script_url': razorpay.CHECKOUT_SCRIPT, 'name': 'MAXIMUMOS',
        'description': f'{plan(body.plan)["name"]} plan · {format_inr(amount)}/month incl. GST{when}',
        'prefill_name': user.get('name', ''), 'prefill_email': user.get('email', ''), 'first_charge_at': state['trial_ends_at'] if deferred else None, 'amount_paise': amount,
    }


@router.post('/checkout/verify', response_model=SubscriptionOut)
async def verify_checkout(body: CheckoutVerifyIn, user: dict = Depends(manage_billing)):
    gw = razorpay.gateway()
    if not gw.configured:
        raise HTTPException(503, "Online payments aren't set up yet.")
    sub = await _subscription(user['org_id'])
    autopay = sub.get('autopay') or {}
    stored_id = autopay.get('gateway_subscription_id')
    # Verify against the subscription id we stored, never the one the browser sent back.
    if not stored_id or autopay.get('status') not in ('pending', 'authorized') or body.razorpay_subscription_id != stored_id \
            or not gw.checkout_signature_valid(body.razorpay_payment_id, stored_id, body.razorpay_signature):
        raise HTTPException(400, "We couldn't verify this payment authorisation. No changes were made.")
    now = _now()

    async def authorise(session):
        await db.subscriptions.update_one(
            {'org_id': user['org_id'], 'autopay.gateway_subscription_id': stored_id},
            {'$set': {'autopay.status': 'authorized', 'autopay.authorized_at': autopay.get('authorized_at') or now.isoformat(), 'autopay.payment_id': body.razorpay_payment_id},
             '$push': _push_history(history_entry('autopay.authorized', plan(autopay['plan'])['name'], at=now))},
            session=session,
        )
        await audit(user['org_id'], user['id'], 'billing.autopay_authorized', plan(autopay['plan'])['name'], session=session)

    await transaction(authorise)
    return await subscription_out(user)


@router.post('/cancel', response_model=SubscriptionOut)
async def cancel(user: dict = Depends(manage_billing)):
    now = _now()
    sub = await _subscription(user['org_id'])
    state = resolve(sub, now)
    autopay = sub.get('autopay') or {}
    gw = razorpay.gateway()
    paid = state['phase'] in ('active', 'past_due')
    if not paid and autopay.get('status') not in ('pending', 'authorized'):
        raise HTTPException(400, "There's no autopay or paid plan to cancel.")
    if autopay.get('gateway_subscription_id') and autopay.get('gateway') == gw.name:
        if not gw.configured:
            raise HTTPException(503, "Online payments aren't set up, so the mandate can't be cancelled right now.")
        try:  # cancel at the provider first so the customer can never be charged after cancelling here
            await gw.cancel_subscription(autopay['gateway_subscription_id'], at_cycle_end=paid)
        except razorpay.GatewayError as exc:
            raise HTTPException(502, "Couldn't reach the payment provider. Nothing was cancelled — please try again.") from exc
    update = {'status': 'cancelled', 'cancel_at_period_end': True, 'autopay.status': 'cancelled'} if paid else {'autopay.status': 'cancelled'}
    detail = f'Plan ends {format_date(state["access_until"])}' if paid and state['access_until'] else 'Autopay cancelled'

    async def apply(session):
        await db.subscriptions.update_one({'org_id': user['org_id']}, {'$set': update, '$push': _push_history(history_entry('billing.cancelled', detail, at=now))}, session=session)
        await audit(user['org_id'], user['id'], 'billing.cancelled', detail, session=session)

    await transaction(apply)
    return await subscription_out(user)


@router.post('/webhooks/razorpay')
async def razorpay_webhook(request: Request):
    gw = razorpay.gateway()
    if not gw.configured:
        raise HTTPException(503, 'Payments are not configured')
    raw = await request.body()
    if len(raw) > MAX_WEBHOOK_BYTES:
        raise HTTPException(413, 'Payload too large')
    if not gw.webhook_signature_valid(raw, request.headers.get('x-razorpay-signature', '')):
        raise HTTPException(400, 'Invalid signature')
    try:
        payload = json.loads(raw)
    except ValueError as exc:
        raise HTTPException(400, 'Invalid JSON') from exc
    event = str(payload.get('event', ''))
    event_id = request.headers.get('x-razorpay-event-id') or digest(raw.decode('utf-8', 'replace'))
    try:
        await db.billing_events.insert_one({'event_id': event_id, 'event': event, 'received_at': _now()})
    except DuplicateKeyError:
        return {'status': 'duplicate'}
    if event in ('payment.captured', 'order.paid'):
        payment = ((payload.get('payload') or {}).get('payment') or {}).get('entity') or {}
        order = await db.online_orders.find_one({'order_id': payment.get('order_id')}, {'_id': 0}) if payment.get('order_id') else None
        if not order:
            return {'status': 'ignored'}
        try:
            return {'status': await payments.record_online(order, payment)}
        except Exception:
            await db.billing_events.delete_one({'event_id': event_id})  # let Razorpay's retry try again
            raise
    entity = ((payload.get('payload') or {}).get('subscription') or {}).get('entity') or {}
    sub = await db.subscriptions.find_one({'autopay.gateway_subscription_id': entity.get('id')}, {'_id': 0}) if entity.get('id') else None
    if not sub:
        return {'status': 'ignored'}
    now = _now()
    update = webhook_update(sub, event, entity, now)
    if update is None:
        return {'status': 'ignored'}

    async def apply(session):
        await db.subscriptions.update_one({'org_id': sub['org_id'], 'autopay.gateway_subscription_id': entity['id']},
                                          {'$set': update, '$push': _push_history(history_entry(event, entity.get('status', ''), at=now))}, session=session)
        await audit(sub['org_id'], None, f'billing.{event}', entity.get('status', ''), session=session)

    await transaction(apply)
    return {'status': 'ok'}
