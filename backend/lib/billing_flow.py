"""Applies verified Razorpay subscription events to a business's subscription record.

Two sources, one code path: signature-verified webhooks (routers/billing.py) and a polling fallback
(`reconcile`) that asks Razorpay directly when an expected charge hasn't been reported yet — webhooks
can be delayed, and they never reach a local preview. Every effect is idempotent: a charge is applied
once per payment id, a bill once per payment (lib/platform_bills.py), a follow-up task once per key.
"""

import logging
from datetime import datetime, timedelta, timezone

from lib import billing_tasks, notify, platform_bills, razorpay
from lib.audit import audit
from lib.billing import SWITCH_OPEN, history_entry, resolve, switch_event_update, unused_refund_paise, webhook_update
from lib.db import db, transaction
from lib.plans import plan as plan_info, price_with_gst_paise

logger = logging.getLogger(__name__)
HISTORY_LIMIT = 50
MIN_REFUND_PAISE = 100
RECONCILE_EVERY = timedelta(minutes=10)
RECONCILE_AFTER = timedelta(minutes=3)
RECONCILE_WINDOW = timedelta(days=3)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _dt(value: str | None) -> datetime | None:
    if not value:
        return None
    parsed = datetime.fromisoformat(value)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def push_history(entry: dict) -> dict:
    return {'history': {'$each': [entry], '$slice': -HISTORY_LIMIT}}


async def find_by_gateway_id(gateway_subscription_id: str) -> dict | None:
    return await db.subscriptions.find_one({'$or': [{'autopay.gateway_subscription_id': gateway_subscription_id},
                                                    {'switch.gateway_subscription_id': gateway_subscription_id}]}, {'_id': 0})


async def apply_event(event: str, entity: dict, payment: dict | None, *, now: datetime | None = None, source: str = 'webhook') -> str:
    now = now or utcnow()
    gateway_id = entity.get('id')
    sub = await find_by_gateway_id(gateway_id) if gateway_id else None
    if not sub:
        return 'ignored'
    payment_id = (payment or {}).get('id')
    if event == 'subscription.charged' and payment_id and (sub.get('last_payment') or {}).get('payment_id') == payment_id:
        return 'duplicate'
    on_switch = (sub.get('switch') or {}).get('gateway_subscription_id') == gateway_id
    update = switch_event_update(sub, event, entity, now) if on_switch else webhook_update(sub, event, entity, now)
    if update is None:
        return 'ignored'
    promoted = on_switch and 'autopay' in update
    if event == 'subscription.charged' and payment_id:
        update['last_payment'] = {'payment_id': payment_id, 'amount_paise': int(payment.get('amount') or 0), 'subscription_id': gateway_id, 'at': now.isoformat()}
    changes = {'$set': update, '$push': push_history(history_entry(event, entity.get('status', ''), at=now))}
    old_id = (sub.get('autopay') or {}).get('gateway_subscription_id')
    if promoted and old_id:
        changes['$addToSet'] = {'previous_subscription_ids': old_id}
    guard = {'org_id': sub['org_id'], 'switch.gateway_subscription_id' if on_switch else 'autopay.gateway_subscription_id': gateway_id}

    async def apply(session):
        await db.subscriptions.update_one(guard, changes, session=session)
        await audit(sub['org_id'], None, f'billing.{event}', f'{entity.get("status", "")} · {source}', session=session)

    await transaction(apply)
    if promoted:
        await _after_promotion(sub, now)
    if event == 'subscription.charged' and payment_id:
        fresh = await db.subscriptions.find_one({'org_id': sub['org_id']}, {'_id': 0})
        await platform_bills.issue_charge_bill(sub['org_id'], payment_id=payment_id, amount_paise=int(payment.get('amount') or 0), plan_key=fresh['plan'],
                                               period_start=fresh.get('current_period_start'), period_end=fresh.get('current_period_end'), paid_at=now)
    return 'ok'


async def _after_promotion(before: dict, now: datetime) -> None:
    """The switch subscription was charged: retire the old mandate and refund unused days after an upgrade."""
    switch, old = before['switch'], before.get('autopay') or {}
    old_id, new_name = old.get('gateway_subscription_id'), plan_info(switch['plan'])['name']
    org_id = before['org_id']
    if old_id and old.get('status') != 'cancelled':
        await billing_tasks.queue(org_id, 'cancel_subscription', {'subscription_id': old_id, 'at_cycle_end': switch.get('kind') != 'upgrade'}, f'cancel:{old_id}', now=now)
    if switch.get('kind') == 'upgrade' and old_id and before.get('plan') in ('starter', 'professional', 'business'):
        last = before.get('last_payment') or {}
        same = last.get('subscription_id') == old_id
        paid = int(last.get('amount_paise') or 0) if same else price_with_gst_paise(plan_info(before['plan'])['price_inr'])
        refund = unused_refund_paise(paid, before.get('current_period_start'), before.get('current_period_end'), now)
        if refund >= MIN_REFUND_PAISE:
            reason = f'Refund for the unused days of your {plan_info(before["plan"])["name"]} plan after upgrading to {new_name}.'
            await billing_tasks.queue(org_id, 'refund', {'subscription_id': old_id, 'payment_id': last.get('payment_id') if same else None,
                                                         'paid_paise': paid if same else 0, 'amount_paise': refund, 'reason': reason},
                                      f'refund:{old_id}:upgrade', now=now)
    await notify.safe_notify_members(org_id, 'billing', f"You're now on {new_name}", f'{new_name} is active. Autopay continues on the new plan.',
                                     '/app/settings?tab=billing', dedupe=f'switched:{switch["gateway_subscription_id"]}')


def _reconcile_target(sub: dict, now: datetime) -> tuple[str, datetime] | None:
    """Which Razorpay subscription we're waiting on for this business, and since when."""
    switch = sub.get('switch') or {}
    if switch.get('status') == 'authorized':
        return switch['gateway_subscription_id'], _dt(switch.get('starts_at')) or _dt(switch.get('authorized_at')) or now
    autopay = sub.get('autopay') or {}
    if autopay.get('status') == 'authorized' and resolve(sub, now)['phase'] in ('activating', 'trial_converting'):
        return autopay['gateway_subscription_id'], _dt(autopay.get('start_at')) or _dt(autopay.get('authorized_at')) or now
    return None


async def reconcile(now: datetime | None = None) -> int:
    """Ask Razorpay about charges we're expecting but haven't heard about (each business at most every 10 minutes)."""
    now = now or utcnow()
    gw = razorpay.gateway()
    if not gw.configured:
        return 0
    applied = 0
    # Waiting on a charge: a plan change, a trial converting, or a Free business that just bought a plan
    # (Free is stored as status "active" on plan "free", so check the plan as well as the status).
    rows = await db.subscriptions.find({'$or': [{'switch.status': {'$in': list(SWITCH_OPEN)}},
                                                {'autopay.status': 'authorized', 'status': {'$ne': 'active'}},
                                                {'autopay.status': 'authorized', 'plan': 'free'}]},
                                       {'_id': 0}).limit(200).to_list(200)
    for sub in rows:
        target = _reconcile_target(sub, now)
        checked = _dt(sub.get('reconcile_checked_at'))
        if not target or now < target[1] + RECONCILE_AFTER or now > target[1] + RECONCILE_WINDOW or (checked and now - checked < RECONCILE_EVERY):
            continue
        gateway_id = target[0]
        await db.subscriptions.update_one({'org_id': sub['org_id']}, {'$set': {'reconcile_checked_at': now.isoformat()}})
        try:
            entity = await gw.fetch_subscription(gateway_id)
            status = entity.get('status')
            if status == 'active' and int(entity.get('paid_count') or 0) >= 1:
                paid = sorted((row for row in await gw.subscription_invoices(gateway_id) if row.get('status') == 'paid' and row.get('payment_id')),
                              key=lambda row: row.get('paid_at') or row.get('billing_start') or 0)
                payment = {'id': paid[-1]['payment_id'], 'amount': paid[-1].get('amount_paid') or paid[-1].get('amount')} if paid else None
                result = await apply_event('subscription.charged', entity, payment, now=now, source='reconcile')
            elif status in ('pending', 'halted', 'cancelled', 'completed'):
                result = await apply_event(f'subscription.{status}', entity, None, now=now, source='reconcile')
            else:
                continue
            applied += 1 if result == 'ok' else 0
        except razorpay.GatewayError:
            logger.warning('Subscription reconcile failed for one business')
    return applied
