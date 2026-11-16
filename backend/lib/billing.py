"""Subscription state: trial → autopay → paid, with grace periods. Pure and unit-tested.

The stored `subscriptions` document records facts (trial dates, autopay mandate, gateway status
from verified webhooks). `resolve()` turns those facts plus the current time into the plan a
business is entitled to right now, so expiry needs no background job and is never off by a day.

Phases:
  free              — on the Free plan (never trialled, trial ended, or a paid plan lapsed)
  trial             — inside the free trial (14 days of Starter, or a launch-offer month of Starter or Professional)
  trial_converting  — trial over, autopay authorised, first charge not confirmed yet (≤ 3 days)
  activating        — autopay authorised for an immediate paid plan, waiting for the charge webhook
  active            — paid and current
  past_due          — a charge failed; plan kept during the 7-day grace period
  cancelled         — cancelled; plan kept until the paid period ends
  complimentary     — MAXIMUMOS support gave a higher plan free until a date (admin console); the
                      underlying phase is kept in `base_phase` / `base_plan`
"""

import math
from datetime import datetime, timedelta, timezone
from typing import Optional

from lib.plans import PAID_PLANS, PAST_DUE_GRACE_DAYS, PLAN_KEYS, TRIAL_DAYS, TRIAL_PLAN, plan as plan_info

CONVERSION_GRACE = timedelta(days=3)
ACTIVATION_WINDOW = timedelta(days=2)


def _dt(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    parsed = datetime.fromisoformat(value)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _days_until(moment: datetime, now: datetime) -> int:
    return max(0, math.ceil((moment - now).total_seconds() / 86400))


def _switch_view(switch: Optional[dict]) -> Optional[dict]:
    if not switch or switch.get('status') not in ('pending', 'authorized', 'failed'):
        return None
    return {key: switch.get(key) for key in ('plan', 'kind', 'status', 'starts_at')}


def resolve(sub: Optional[dict], now: datetime) -> dict:
    out = _resolve(sub, now)
    comp = (sub or {}).get('comp') or {}
    until = _dt(comp.get('until'))
    out.update(base_plan=out['plan'], base_phase=out['phase'], comp_until=None)
    if comp.get('plan') in PAID_PLANS and until and now < until and PLAN_KEYS.index(comp['plan']) > PLAN_KEYS.index(out['plan']):
        out.update(plan=comp['plan'], phase='complimentary', comp_until=comp['until'], access_until=comp['until'])
    return out


def _resolve(sub: Optional[dict], now: datetime) -> dict:
    sub = sub or {}
    trial = sub.get('trial') or None
    autopay = sub.get('autopay') or {}
    status = sub.get('status', 'active')
    stored_plan = sub.get('plan', 'free')
    autopay_status = autopay.get('status')
    period_end = _dt(sub.get('current_period_end'))
    out = {
        'plan': 'free', 'phase': 'free', 'trial_plan': trial['plan'] if trial else None,
        'trial_ends_at': trial['ends_at'] if trial else None, 'trial_days_left': None, 'trial_used': bool(trial),
        'trial_days_total': _days_until(_dt(trial['ends_at']), _dt(trial['started_at'])) if trial and trial.get('started_at') else None,
        'autopay_status': autopay_status, 'autopay_plan': autopay.get('plan'), 'next_charge_at': None,
        'access_until': None, 'grace_until': sub.get('grace_until'), 'cancel_at_period_end': bool(sub.get('cancel_at_period_end')),
        'switch': _switch_view(sub.get('switch')),
    }

    if status in ('active', 'past_due', 'cancelled') and stored_plan in PAID_PLANS:
        if status == 'active' and not (sub.get('cancel_at_period_end') and period_end and period_end <= now):
            return {**out, 'plan': stored_plan, 'phase': 'active', 'next_charge_at': None if sub.get('cancel_at_period_end') else sub.get('current_period_end'), 'access_until': sub.get('current_period_end')}
        if status == 'past_due':
            grace = _dt(sub.get('grace_until'))
            if grace and now < grace:
                return {**out, 'plan': stored_plan, 'phase': 'past_due', 'access_until': sub.get('grace_until')}
        if status == 'cancelled' and period_end and now < period_end:
            return {**out, 'plan': stored_plan, 'phase': 'cancelled', 'access_until': sub.get('current_period_end')}
        held = scheduled_switch_holds(sub, now)
        if held:  # the period just ended and the scheduled plan's first charge is on its way
            return {**out, 'plan': held, 'phase': 'active'}
        return out  # lapsed paid plan → Free

    if trial and status == 'trialing':
        ends = _dt(trial['ends_at'])
        if now < ends:
            return {**out, 'plan': trial['plan'], 'phase': 'trial', 'trial_days_left': _days_until(ends, now),
                    'access_until': trial['ends_at'], 'next_charge_at': trial['ends_at'] if autopay_status == 'authorized' and autopay.get('plan') == trial['plan'] else None}
        if autopay_status == 'authorized' and autopay.get('plan') == trial['plan'] and now < ends + CONVERSION_GRACE:
            return {**out, 'plan': trial['plan'], 'phase': 'trial_converting', 'trial_days_left': 0, 'next_charge_at': trial['ends_at']}
        return {**out, 'trial_days_left': 0}

    if autopay_status == 'authorized' and autopay.get('plan') in PAID_PLANS:
        authorized = _dt(autopay.get('authorized_at'))
        if authorized and now < authorized + ACTIVATION_WINDOW:
            return {**out, 'phase': 'activating'}
    return out


def trial_blocker(sub: Optional[dict], now: datetime, user_already_trialled: bool) -> Optional[str]:
    """Why this business can't start the trial right now, or None if it can."""
    state = resolve(sub, now)
    if (sub or {}).get('trial'):
        return 'This business has already used its free trial.'
    if user_already_trialled:
        return "You've already used a free trial on another business."
    if state['plan'] != 'free' or state['phase'] not in ('free',):
        return 'Free trials are only available on the Free plan.'
    return None


def _ts(value) -> Optional[str]:
    return datetime.fromtimestamp(int(value), tz=timezone.utc).isoformat() if value else None


def webhook_update(sub: dict, event: str, entity: dict, now: datetime) -> Optional[dict]:
    """Fields to $set for a verified Razorpay subscription event, or None to ignore it.

    A business that has never completed a paid period gets no grace on a failed first charge:
    the mandate is marked failed and the trial simply ends, so trial + grace can't be stacked.
    """
    autopay = sub.get('autopay') or {}
    ever_paid = bool(sub.get('current_period_end'))
    if event == 'subscription.authenticated':
        if autopay.get('status') in ('cancelled', 'failed'):
            return None  # late, out-of-order delivery after the user cancelled — don't resurrect the mandate
        return {'autopay.status': 'authorized', 'autopay.authorized_at': autopay.get('authorized_at') or now.isoformat()}
    if event in ('subscription.activated', 'subscription.charged'):
        update = {'status': 'active', 'plan': autopay.get('plan', sub.get('plan', 'free')), 'gateway': 'razorpay', 'cancel_at_period_end': False,
                  'grace_until': None, 'autopay.status': 'authorized'}
        if entity.get('current_end'):
            update.update({'current_period_start': _ts(entity.get('current_start')), 'current_period_end': _ts(entity.get('current_end'))})
        return update
    if event in ('subscription.pending', 'subscription.halted'):
        if not ever_paid:
            return {'autopay.status': 'failed'}
        return {'status': 'past_due', 'grace_until': sub.get('grace_until') or (now + timedelta(days=PAST_DUE_GRACE_DAYS)).isoformat()}
    if event in ('subscription.cancelled', 'subscription.completed'):
        if sub.get('status') == 'active' and ever_paid:
            return {'status': 'cancelled', 'cancel_at_period_end': True, 'autopay.status': 'cancelled'}
        return {'autopay.status': 'cancelled'}
    return None


def trial_document(user_id: str, now: datetime, plan: str = TRIAL_PLAN, days: int = TRIAL_DAYS, *, offer: str | None = None) -> dict:
    doc = {'plan': plan, 'started_at': now.isoformat(), 'ends_at': (now + timedelta(days=days)).isoformat(), 'started_by': user_id}
    if offer:
        doc['offer'] = offer  # e.g. 'launch': the free month from the launch offer
    return doc


def trial_label(trial: dict) -> str:
    """How the history and audit log describe a trial, e.g. '30-day Professional trial (launch offer)'."""
    days = _days_until(_dt(trial['ends_at']), _dt(trial['started_at']))
    return f"{days}-day {plan_info(trial['plan'])['name']} trial" + (' (launch offer)' if trial.get('offer') == 'launch' else '')


def history_entry(event: str, detail: str = '', *, at: Optional[datetime] = None) -> dict:
    return {'at': (at or datetime.now(timezone.utc)).isoformat(), 'event': event, 'detail': detail[:200]}


# ---------- switching between paid plans ----------
#
# Razorpay can't change the plan of a UPI Autopay or e-mandate subscription, so a switch is a NEW
# subscription (mandate) kept in `switch` until it is charged, then promoted to `autopay`:
#   upgrade   — higher price while active: charged now; the old mandate is cancelled at once and the
#               unused part of its last payment is refunded (pro rata by time).
#   scheduled — lower price, or continuing after a cancellation: starts when the paid period ends; the
#               old mandate is cancelled at the end of its cycle, so the two never both charge.
# Events for subscriptions that were replaced are ignored (see `previous_subscription_ids`).

SWITCH_OPEN = ('pending', 'authorized')


def switch_kind(state: dict, target_plan: str, prices: dict[str, int]) -> str:
    return 'upgrade' if state['phase'] == 'active' and prices[target_plan] > prices[state['plan']] else 'scheduled'


def change_blocker(sub: Optional[dict], state: dict, target_plan: str) -> Optional[str]:
    """Why this business can't switch to target_plan right now, or None."""
    switch = (sub or {}).get('switch') or {}
    if state['phase'] not in ('active', 'cancelled'):
        if state['phase'] == 'past_due':
            return 'A payment is overdue. Once it goes through you can change plans.'
        return 'Plan changes are for paid plans. Use "Set up autopay" to choose a plan.'
    if switch.get('status') in SWITCH_OPEN:
        return 'A plan change is already waiting. Cancel it first to choose a different one.'
    if target_plan == state['plan'] and state['phase'] == 'active':
        return "You're already on this plan."
    if not (sub or {}).get('current_period_end'):
        return "We couldn't find your current billing period. Please contact support to change plans."
    return None


def unused_refund_paise(amount_paise: int, period_start: Optional[str], period_end: Optional[str], now: datetime) -> int:
    """The unused share of a period's payment, by time, rounded down to the paisa (0 if unknown)."""
    start, end = _dt(period_start), _dt(period_end)
    if not (start and end) or end <= start or now >= end or amount_paise <= 0:
        return 0
    remaining = (end - max(now, start)).total_seconds()
    return int(amount_paise * remaining // (end - start).total_seconds())


def promotion_update(sub: dict, entity: dict, now: datetime) -> dict:
    """$set that makes the charged switch subscription the business's plan."""
    switch = sub['switch']
    update = {
        'status': 'active', 'plan': switch['plan'], 'gateway': switch.get('gateway', 'razorpay'), 'cancel_at_period_end': False, 'grace_until': None,
        'autopay': {'status': 'authorized', 'plan': switch['plan'], 'gateway': switch.get('gateway', 'razorpay'),
                    'gateway_subscription_id': switch['gateway_subscription_id'], 'created_at': switch.get('created_at'),
                    'authorized_at': switch.get('authorized_at') or now.isoformat(), 'start_at': switch.get('starts_at')},
        'switch': None,
    }
    if entity.get('current_end'):
        update.update({'current_period_start': _ts(entity.get('current_start')), 'current_period_end': _ts(entity.get('current_end'))})
    return update


def switch_event_update(sub: dict, event: str, entity: dict, now: datetime) -> Optional[dict]:
    """$set for a verified event on the pending switch subscription, or None to ignore it."""
    switch = sub.get('switch') or {}
    if switch.get('status') not in SWITCH_OPEN:
        return None
    if event == 'subscription.authenticated':
        return {'switch.status': 'authorized', 'switch.authorized_at': switch.get('authorized_at') or now.isoformat()}
    if event in ('subscription.activated', 'subscription.charged'):
        return promotion_update(sub, entity, now)
    if event in ('subscription.pending', 'subscription.halted'):
        return {'switch.status': 'failed', 'switch.failed_at': now.isoformat()}
    if event in ('subscription.cancelled', 'subscription.completed'):
        return {'switch.status': 'cancelled'}
    return None


def scheduled_switch_holds(sub: Optional[dict], now: datetime) -> Optional[str]:
    """While an authorised scheduled switch is about to be charged at the period end, the business keeps
    the new plan for up to CONVERSION_GRACE instead of dropping to Free in between. Returns that plan."""
    switch = (sub or {}).get('switch') or {}
    starts = _dt(switch.get('starts_at'))
    if switch.get('status') == 'authorized' and switch.get('kind') == 'scheduled' and starts and starts <= now < starts + CONVERSION_GRACE:
        return switch.get('plan')
    return None
