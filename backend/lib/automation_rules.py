"""Pure rules for automations and notifications: reminder stages, the schedule, weekly figures and
who receives which notification. No database, network or settings, so it is unit-tested directly.
"""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from lib.receivables import balance_paise, format_inr, reminder_candidates, summarise

IST = ZoneInfo('Asia/Kolkata')
RUN_AT = time(9, 0)

# (days overdue the stage starts at, key, label, tone). Each stage is emailed at most once per invoice.
STAGES = (
    (-3, 'before_due', 'Due in 3 days or less', 'friendly'),
    (1, 'overdue_1', '1 day overdue', 'friendly'),
    (7, 'overdue_7', '7 days overdue', 'friendly'),
    (15, 'overdue_15', '15 days overdue', 'firm'),
    (30, 'overdue_30', '30 days overdue', 'firm'),
)

ALL_ROLES = ('owner', 'admin', 'accountant', 'staff')
FINANCE_ROLES = ('owner', 'admin', 'accountant')
# key: (label, channel, roles that may receive it, default)
PREFERENCES = {
    'overdue': ('Invoice overdue alerts', 'in_app', FINANCE_ROLES, True),
    'payments': ('Payment received', 'in_app', FINANCE_ROLES, True),
    'leads': ('New lead added', 'in_app', ALL_ROLES, True),
    'follow_ups': ('Follow-ups due today', 'in_app', ALL_ROLES, True),
    'weekly_summary': ('Weekly business summary email', 'email', FINANCE_ROLES, True),
}
# Always delivered to these roles; not user-configurable.
ESSENTIAL = {'billing': ('owner',), 'system': ('owner', 'admin'), 'claims': FINANCE_ROLES}
# Emails to a business's customers, each with its own unsubscribe.
CUSTOMER_CATEGORIES = {'payment_reminders': 'Payment reminder emails', 'payment_receipts': 'Thank-you emails for payments'}


def stage_for(days: int):
    """The reminder stage an invoice is in on a given day, or None (not due within 3 days yet)."""
    if -3 <= days <= 0:
        return STAGES[0]
    chosen = None
    for stage in STAGES[1:]:
        if days >= stage[0]:
            chosen = stage
    return chosen


def slot(day: date) -> datetime:
    return datetime.combine(day, RUN_AT, IST)


def week_key(day: date) -> str:
    year, week, _ = day.isocalendar()
    return f'{year}-W{week:02d}'


def due_periods(now: datetime) -> list[tuple[str, str]]:
    """Runs that are due at `now`: the daily run from 09:00 IST, the weekly run from Monday 09:00 IST (same day only)."""
    local = now.astimezone(IST)
    if local.time() < RUN_AT:
        return []
    periods = [('daily', local.date().isoformat())]
    if local.weekday() == 0:
        periods.append(('weekly', week_key(local.date())))
    return periods


def last_week(run_date: date) -> tuple[date, date]:
    """Monday..Sunday of the week before the week containing `run_date`."""
    monday = run_date - timedelta(days=run_date.weekday())
    return monday - timedelta(days=7), monday - timedelta(days=1)


def summarise_week(invoices: list[dict], expenses: list[dict], customers: list[dict], start: date, end: date, today: date) -> dict:
    """Last week's figures (start..end inclusive) plus where receivables stand today."""
    lo, hi = start.isoformat(), end.isoformat()
    sent = [i for i in invoices if i['status'] != 'draft']
    billed = sum(i['total_paise'] for i in sent if lo <= i['issue_date'] <= hi)
    collected = sum(p['amount_paise'] for i in sent for p in i.get('payments') or [] if lo <= p['received_on'] <= hi)
    spent = sum(e['amount_paise'] for e in expenses if lo <= e['date'] <= hi)
    now_totals = summarise(invoices, [], today)
    overdue = [r for r in reminder_candidates(invoices, today) if r['bucket'] == 'overdue']
    week_ahead = (today + timedelta(days=6)).isoformat()
    follow_ups = sum(1 for c in customers if c.get('next_follow_up') and c['next_follow_up'] <= week_ahead and c.get('segment') != 'inactive')
    new_customers = sum(1 for c in customers if lo <= (c.get('created_at') or '')[:10] <= hi)
    return {
        'rows': [
            ('Billed (invoices issued)', format_inr(billed)),
            ('Collected', format_inr(collected)),
            ('Expenses', format_inr(spent)),
            ('Outstanding today', format_inr(now_totals['outstanding_paise'])),
            ('Overdue today', f'{format_inr(now_totals["overdue_paise"])} · {len(overdue)} invoice{"" if len(overdue) == 1 else "s"}'),
            ('New customers', str(new_customers)),
        ],
        'overdue': [{'customer_name': r['customer_name'], 'number': r['number'], 'balance': format_inr(balance_paise(r)),
                     'timing': f'{r["days_overdue"]} day{"" if r["days_overdue"] == 1 else "s"} overdue'} for r in overdue[:5]],
        'follow_ups_due': follow_ups,
        'billed_paise': billed, 'collected_paise': collected, 'expenses_paise': spent,
    }


def allowed_preferences(role: str) -> list[str]:
    return [key for key, (_, _, roles, _) in PREFERENCES.items() if role in roles]


def mask_email(email: str) -> str:
    local, _, domain = email.partition('@')
    return f'{local[:2]}{"*" * max(1, min(len(local) - 2, 4))}@{domain}' if domain else '***'
