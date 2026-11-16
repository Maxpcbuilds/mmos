"""Platform business metrics for the admin console. Pure and unit-tested; money is integer paise.

Definitions (shown in the console next to each figure):
  MRR          monthly plan price before GST of every business that is paying right now (active, in a
               payment-retry grace period, or cancelled but still inside its paid month). Trials and
               complimentary plans are not revenue.
  Cancelling   the part of MRR from businesses that cancelled and won't renew.
  Churn (30d)  businesses whose paid access ended in the last 30 days ÷ (those + businesses paying now).
  Trial conv.  trials that ended in the last 90 days and have since paid at least once ÷ those trials.
  Revenue      money actually collected per month = subscription bills − refunds (incl. GST once registered), IST months.
"""

from collections import Counter
from datetime import date, datetime, timedelta, timezone

from lib.billing import resolve
from lib.plans import PAID_PLANS, plan as plan_info

PAYING_PHASES = ('active', 'past_due', 'cancelled')
IST = timezone(timedelta(hours=5, minutes=30))
MONTHS = ('Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec')


def _dt(value):
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    parsed = datetime.fromisoformat(value)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def monthly_price_paise(plan_key: str) -> int:
    return plan_info(plan_key)['price_inr'] * 100


def is_paying(state: dict) -> bool:
    return state['base_phase'] in PAYING_PHASES and state['base_plan'] in PAID_PLANS


def subscription_summary(subs: list[dict], org_ids: list[str], now: datetime) -> dict:
    """Plan mix over ALL businesses (missing subscription = Free), MRR and who is paying."""
    by_org = {s['org_id']: s for s in subs}
    mix: Counter = Counter()
    mrr = cancelling = 0
    paying_by_plan: Counter = Counter()
    for org_id in org_ids:
        state = resolve(by_org.get(org_id), now)
        if state['phase'] == 'complimentary':
            mix['complimentary'] += 1
        elif state['phase'] in ('trial', 'trial_converting'):
            mix['trial'] += 1
        else:
            mix[state['plan'] if state['plan'] in PAID_PLANS else 'free'] += 1
        if is_paying(state):
            price = monthly_price_paise(state['base_plan'])
            mrr += price
            paying_by_plan[state['base_plan']] += 1
            if state['base_phase'] == 'cancelled':
                cancelling += price
    return {'plan_mix': {key: mix.get(key, 0) for key in ('free', 'trial', 'complimentary', *PAID_PLANS)}, 'mrr_paise': mrr, 'arr_paise': mrr * 12,
            'mrr_cancelling_paise': cancelling, 'paying_by_plan': {key: paying_by_plan.get(key, 0) for key in PAID_PLANS},
            'paying': sum(paying_by_plan.values()), 'trials': mix.get('trial', 0), 'complimentary': mix.get('complimentary', 0)}


def churn_30d_pct(subs: list[dict], now: datetime) -> float | None:
    paying = churned = 0
    for sub in subs:
        state = resolve(sub, now)
        if is_paying(state):
            paying += 1
            continue
        end = _dt(sub.get('current_period_end'))
        grace = _dt(sub.get('grace_until'))
        ended = max(filter(None, (end, grace)), default=None)
        if sub.get('plan') in PAID_PLANS and ended and now - timedelta(days=30) <= ended <= now:
            churned += 1
    base = paying + churned
    return round(churned * 100 / base, 1) if base else None


def trial_conversion_pct(subs: list[dict], now: datetime) -> float | None:
    started = converted = 0
    for sub in subs:
        trial = sub.get('trial') or {}
        ended = _dt(trial.get('ends_at'))  # measured from the end, so a trial extended by support still counts
        if not ended or not (now - timedelta(days=90) <= ended <= now):
            continue
        started += 1
        if sub.get('current_period_end') or sub.get('last_payment'):
            converted += 1
    return round(converted * 100 / started, 1) if started else None


def ist_month(value) -> str:
    return _dt(value).astimezone(IST).strftime('%Y-%m')


def month_keys(today: date, months: int) -> list[str]:
    keys, year, month = [], today.year, today.month
    for _ in range(months):
        keys.append(f'{year}-{month:02d}')
        month -= 1
        if month == 0:
            year, month = year - 1, 12
    return list(reversed(keys))


def label(month_key: str) -> str:
    return f'{MONTHS[int(month_key[5:]) - 1]} {month_key[2:4]}'


def revenue_by_month(bills: list[dict], today: date, months: int = 6) -> list[dict]:
    keys = month_keys(today, months)
    rows = {key: {'month': key, 'label': label(key), 'collected_paise': 0, 'refunded_paise': 0} for key in keys}
    for bill in bills:
        key = bill.get('issue_date', '')[:7]
        if key in rows:
            rows[key]['refunded_paise' if bill['kind'] == 'credit_note' else 'collected_paise'] += bill['total_paise']
    for row in rows.values():
        row['net_paise'] = row['collected_paise'] - row['refunded_paise']
    return [rows[key] for key in keys]


def weekly_signups(created: list, today: date, weeks: int = 8) -> list[dict]:
    """Businesses created per IST week (Monday start), oldest first."""
    monday = today - timedelta(days=today.weekday())
    starts = [monday - timedelta(weeks=n) for n in range(weeks - 1, -1, -1)]
    counts = Counter()
    for value in created:
        if not value:
            continue
        day = _dt(value).astimezone(IST).date()
        week = day - timedelta(days=day.weekday())
        counts[week] += 1
    return [{'week': start.isoformat(), 'label': f'{start.day} {MONTHS[start.month - 1]}', 'count': counts.get(start, 0)} for start in starts]
