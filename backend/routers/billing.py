"""Plans, the free trial (and launch offer), autopay (Razorpay Subscriptions) and verified payment webhooks.

Only the owner manages billing. Payment state changes only through a verified checkout signature
(mandate authorised), a signature-verified webhook (charged, failed, cancelled) or Razorpay's own API
when we poll it (lib/billing_flow.py) — never from anything the browser claims. Switching between
paid plans creates a new mandate (Razorpay can't change UPI / e-mandate subscriptions); see lib/billing.py. Webhooks are exempt from CSRF in lib/http_security.py because they
are authenticated by HMAC instead.
"""

import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pymongo.errors import DuplicateKeyError

from lib import billing_flow, billing_tasks, entitlements, payments, platform_bills, razorpay, whatsapp
from lib.audit import audit
from lib.billing import SWITCH_OPEN, change_blocker, history_entry, resolve, switch_kind, trial_blocker, trial_document, trial_label, unused_refund_paise
from lib.db import db, transaction
from lib.plans import PAID_PLANS, PLANS, catalog, gst_rate_pct, limits_for, plan, price_with_gst_paise, trial_terms
from lib.receivables import format_date, format_inr
from lib.security import digest, get_current_user
from lib.tenancy import manage_billing, require_roles
from models.billing import BillOut, BillSummary, CatalogOut, ChangePreviewOut, CheckoutIn, CheckoutOut, CheckoutVerifyIn, SubscriptionOut, TrialIn

router = APIRouter(prefix='/billing', tags=['billing'])
HISTORY_LIMIT = 50
MAX_WEBHOOK_BYTES = 1_000_000
PRICES = {p['key']: p['price_inr'] for p in PLANS}
read_bills = require_roles('owner', 'accountant')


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
        **state, 'plan_name': current['name'], 'limits': limits_for(state['plan'], state['phase']), 'can_manage': is_owner,
        'features': entitlements.features(state['plan']), 'usage': await entitlements.usage_snapshot(user['org_id'], state['plan'], state['phase']),
        'can_change_plan': is_owner and state['phase'] in ('active', 'cancelled') and not (state['switch'] and state['switch']['status'] in SWITCH_OPEN),
        'can_start_trial': is_owner and blocker is None, 'trial_blocker': blocker,
        'next_charge_paise': price_with_gst_paise(plan(charge_plan)['price_inr']) if charge_plan and state['next_charge_at'] else None,
        'gateway': {'configured': gw.configured, 'plans_available': [p for p in PAID_PLANS if gw.plan_available(p)]},
        'history': list(reversed(sub.get('history') or []))[:10] if is_owner else [],
    }


@router.get('/plans', response_model=CatalogOut)
async def plans():
    """Public: the same catalog drives Landing, Register and Settings."""
    return catalog(whatsapp=whatsapp.available())


@router.get('/subscription', response_model=SubscriptionOut)
async def get_subscription(user: dict = Depends(get_current_user)):
    return await subscription_out(user)


@router.post('/trial', response_model=SubscriptionOut, status_code=201)
async def start_trial(body: TrialIn | None = None, user: dict = Depends(manage_billing)):
    now = _now()
    terms = trial_terms(now=now)
    plan_key = (body.plan if body else None) or terms['plans'][0]
    if plan_key not in terms['plans']:
        offered = ' or '.join(plan(key)['name'] for key in terms['plans'])
        raise HTTPException(409, f"{plan(plan_key)['name']} has no free trial. You can try {offered} free.")
    sub = await _subscription(user['org_id'])
    blocker = trial_blocker(sub, now, await _user_already_trialled(user['id'], user['org_id']))
    if blocker:
        raise HTTPException(409, blocker)
    trial = trial_document(user['id'], now, plan_key, terms['days'], offer='launch' if terms['offer'] else None)

    async def start(session):
        result = await db.subscriptions.update_one(
            {'org_id': user['org_id'], 'trial': {'$exists': False}},
            {'$set': {'status': 'trialing', 'trial': trial}, '$push': _push_history(history_entry('trial.started', trial_label(trial), at=now))},
            session=session,
        )
        if not result.modified_count:
            raise HTTPException(409, 'This business has already used its free trial.')
        await audit(user['org_id'], user['id'], 'billing.trial_started', f'{plan(plan_key)["name"]} until {format_date(trial["ends_at"])}', session=session)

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
    if state['base_phase'] in ('active', 'past_due', 'cancelled'):
        raise HTTPException(409, 'You already have a paid plan. Use "Change plan" to switch.')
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
        'description': f'{plan(body.plan)["name"]} plan · {format_inr(amount)}/month{" incl. GST" if gst_rate_pct() else ""}{when}',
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


def _change_terms(sub: dict, state: dict, target: str, now: datetime) -> dict:
    kind = switch_kind(state, target, PRICES)
    monthly = price_with_gst_paise(PRICES[target])
    if kind == 'upgrade':
        last = sub.get('last_payment') or {}
        same = last.get('subscription_id') == (sub.get('autopay') or {}).get('gateway_subscription_id')
        paid = int(last.get('amount_paise') or 0) if same else price_with_gst_paise(PRICES[state['plan']])
        refund = unused_refund_paise(paid, sub.get('current_period_start'), sub.get('current_period_end'), now)
        return {'kind': kind, 'charge_now_paise': monthly, 'refund_paise': refund if refund >= billing_flow.MIN_REFUND_PAISE else 0, 'starts_at': None, 'monthly_paise': monthly}
    return {'kind': kind, 'charge_now_paise': 0, 'refund_paise': 0, 'starts_at': sub.get('current_period_end'), 'monthly_paise': monthly}


@router.get('/change/preview', response_model=ChangePreviewOut)
async def preview_change(plan_key: str, user: dict = Depends(manage_billing)):
    if plan_key not in PAID_PLANS:
        raise HTTPException(422, 'Choose Starter, Professional or Business.')
    now = _now()
    sub = await _subscription(user['org_id'])
    state = resolve(sub, now)
    blocker = change_blocker(sub, state, plan_key)
    terms = _change_terms(sub, state, plan_key, now) if not blocker else {
        'kind': 'scheduled', 'charge_now_paise': 0, 'refund_paise': 0, 'starts_at': None, 'monthly_paise': price_with_gst_paise(PRICES[plan_key])}
    return {'plan': plan_key, 'plan_name': plan(plan_key)['name'], 'current_plan': state['plan'], 'blocker': blocker, **terms}


@router.post('/change', response_model=CheckoutOut)
async def start_change(body: CheckoutIn, user: dict = Depends(manage_billing)):
    gw = razorpay.gateway()
    if not gw.configured or not gw.plan_available(body.plan):
        raise HTTPException(503, f"The {plan(body.plan)['name']} plan isn't available for online payment yet.")
    now = _now()
    sub = await _subscription(user['org_id'])
    state = resolve(sub, now)
    blocker = change_blocker(sub, state, body.plan)
    if blocker:
        raise HTTPException(409, blocker)
    terms = _change_terms(sub, state, body.plan, now)
    starts_at = terms['starts_at']
    try:
        created = await gw.create_subscription(body.plan, start_at=int(datetime.fromisoformat(starts_at).timestamp()) if starts_at else None,
                                               expire_by=int((now + timedelta(hours=24)).timestamp()),
                                               notes={'org_id': user['org_id'], 'plan': body.plan, 'purpose': f'plan_change:{terms["kind"]}'})
    except razorpay.GatewayError as exc:
        raise HTTPException(502, "Couldn't start checkout with the payment provider. Please try again.") from exc
    switch = {'status': 'pending', 'plan': body.plan, 'kind': terms['kind'], 'gateway': gw.name, 'gateway_subscription_id': created['id'],
              'created_at': now.isoformat(), 'starts_at': starts_at, 'from_plan': state['plan']}
    await db.subscriptions.update_one({'org_id': user['org_id']}, {'$set': {'switch': switch},
                                      '$push': _push_history(history_entry('switch.checkout_started', f'{plan(state["plan"])["name"]} → {plan(body.plan)["name"]}', at=now))})
    when = f', starts {format_date(starts_at)}' if starts_at else ', charged now'
    return {
        'mode': gw.name, 'key_id': gw.key_id, 'subscription_id': created['id'], 'script_url': razorpay.CHECKOUT_SCRIPT, 'name': 'MAXIMUMOS',
        'description': f'{plan(body.plan)["name"]} plan · {format_inr(terms["monthly_paise"])}/month{" incl. GST" if gst_rate_pct() else ""}{when}',
        'prefill_name': user.get('name', ''), 'prefill_email': user.get('email', ''), 'first_charge_at': starts_at, 'amount_paise': terms['monthly_paise'],
    }


@router.post('/change/verify', response_model=SubscriptionOut)
async def verify_change(body: CheckoutVerifyIn, user: dict = Depends(manage_billing)):
    gw = razorpay.gateway()
    if not gw.configured:
        raise HTTPException(503, "Online payments aren't set up yet.")
    sub = await _subscription(user['org_id'])
    switch = sub.get('switch') or {}
    stored_id = switch.get('gateway_subscription_id')
    if not stored_id or switch.get('status') not in SWITCH_OPEN or body.razorpay_subscription_id != stored_id \
            or not gw.checkout_signature_valid(body.razorpay_payment_id, stored_id, body.razorpay_signature):
        raise HTTPException(400, "We couldn't verify this payment authorisation. No changes were made.")
    now = _now()
    detail = f'{plan(switch["from_plan"])["name"] if switch.get("from_plan") else ""} → {plan(switch["plan"])["name"]}'

    async def authorise(session):
        await db.subscriptions.update_one(
            {'org_id': user['org_id'], 'switch.gateway_subscription_id': stored_id},
            {'$set': {'switch.status': 'authorized', 'switch.authorized_at': switch.get('authorized_at') or now.isoformat(), 'switch.payment_id': body.razorpay_payment_id},
             '$push': _push_history(history_entry('switch.authorized', detail, at=now))}, session=session)
        await audit(user['org_id'], user['id'], 'billing.switch_authorized', detail, session=session)

    await transaction(authorise)
    old = sub.get('autopay') or {}
    if switch.get('kind') == 'scheduled' and old.get('gateway_subscription_id') and old.get('status') != 'cancelled':
        # Stop the old mandate at the end of its paid cycle so the two plans never both charge.
        await db.subscriptions.update_one({'org_id': user['org_id']}, {'$set': {'status': 'cancelled', 'cancel_at_period_end': True, 'autopay.status': 'cancelled'}})
        await billing_tasks.queue(user['org_id'], 'cancel_subscription', {'subscription_id': old['gateway_subscription_id'], 'at_cycle_end': True},
                                  f'cancel:{old["gateway_subscription_id"]}', now=now)
    return await subscription_out(user)


@router.post('/change/cancel', response_model=SubscriptionOut)
async def cancel_change(user: dict = Depends(manage_billing)):
    sub = await _subscription(user['org_id'])
    switch = sub.get('switch') or {}
    if switch.get('status') not in (*SWITCH_OPEN, 'failed'):
        raise HTTPException(400, "There's no plan change to cancel.")
    if switch.get('status') in SWITCH_OPEN:
        try:
            await razorpay.gateway().cancel_subscription(switch['gateway_subscription_id'], at_cycle_end=False)
        except razorpay.GatewayError as exc:
            if 'cancel' not in str(exc).lower():
                raise HTTPException(502, "Couldn't reach the payment provider. Nothing was changed — please try again.") from exc
    now = _now()
    await db.subscriptions.update_one({'org_id': user['org_id'], 'switch.gateway_subscription_id': switch['gateway_subscription_id']},
                                      {'$set': {'switch': None}, '$push': _push_history(history_entry('switch.cancelled', plan(switch['plan'])['name'], at=now))})
    await audit(user['org_id'], user['id'], 'billing.switch_cancelled', plan(switch['plan'])['name'])
    return await subscription_out(user)


@router.get('/bills', response_model=list[BillSummary])
async def list_bills(user: dict = Depends(read_bills)):
    return await platform_bills.list_for(user['org_id'])


@router.get('/bills/{bill_id}', response_model=BillOut)
async def get_bill(bill_id: str, user: dict = Depends(read_bills)):
    bill = await platform_bills.find(user['org_id'], bill_id)
    if not bill:
        raise HTTPException(404, 'Bill not found')
    return bill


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
    switch = sub.get('switch') or {}
    if switch.get('status') in SWITCH_OPEN:  # a waiting plan change would otherwise start charging later
        await billing_tasks.queue(user['org_id'], 'cancel_subscription', {'subscription_id': switch['gateway_subscription_id'], 'at_cycle_end': False},
                                  f'cancel:{switch["gateway_subscription_id"]}', now=now)
    update = {'status': 'cancelled', 'cancel_at_period_end': True, 'autopay.status': 'cancelled'} if paid else {'autopay.status': 'cancelled'}
    if switch.get('status') in SWITCH_OPEN:
        update['switch'] = None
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
    payment = ((payload.get('payload') or {}).get('payment') or {}).get('entity') or None
    if not event.startswith('subscription.') or not entity.get('id'):
        return {'status': 'ignored'}
    try:
        return {'status': await billing_flow.apply_event(event, entity, payment, now=_now())}
    except Exception:
        await db.billing_events.delete_one({'event_id': event_id})  # let Razorpay's retry try again
        raise
