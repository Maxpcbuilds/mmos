"""Subscription state: trial → autopay → paid, with grace periods. Pure and unit-tested.

The stored `subscriptions` document records facts (trial dates, autopay mandate, gateway status
from verified webhooks). `resolve()` turns those facts plus the current time into the plan a
business is entitled to right now, so expiry needs no background job and is never off by a day.

Phases:
  free              — on the Free plan (never trialled, trial ended, or a paid plan lapsed)
  trial             — inside the 14-day trial
  trial_converting  — trial over, autopay authorised, first charge not confirmed yet (≤ 3 days)
  activating        — autopay authorised for an immediate paid plan, waiting for the charge webhook
  active            — paid and current
  past_due          — a charge failed; plan kept during the 7-day grace period
  cancelled         — cancelled; plan kept until the paid period ends
"""

import math
from datetime import datetime, timedelta, timezone
from typing import Optional

from lib.plans import PAID_PLANS, PAST_DUE_GRACE_DAYS, TRIAL_DAYS, TRIAL_PLAN

CONVERSION_GRACE = timedelta(days=3)
ACTIVATION_WINDOW = timedelta(days=2)


def _dt(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    parsed = datetime.fromisoformat(value)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _days_until(moment: datetime, now: datetime) -> int:
    return max(0, math.ceil((moment - now).total_seconds() / 86400))


def resolve(sub: Optional[dict], now: datetime) -> dict:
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
        'autopay_status': autopay_status, 'autopay_plan': autopay.get('plan'), 'next_charge_at': None,
        'access_until': None, 'grace_until': sub.get('grace_until'), 'cancel_at_period_end': bool(sub.get('cancel_at_period_end')),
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


def trial_document(user_id: str, now: datetime) -> dict:
    return {'plan': TRIAL_PLAN, 'started_at': now.isoformat(), 'ends_at': (now + timedelta(days=TRIAL_DAYS)).isoformat(), 'started_by': user_id}


def history_entry(event: str, detail: str = '', *, at: Optional[datetime] = None) -> dict:
    return {'at': (at or datetime.now(timezone.utc)).isoformat(), 'event': event, 'detail': detail[:200]}
