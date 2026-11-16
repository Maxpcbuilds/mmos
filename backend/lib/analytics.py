"""Sales analytics, forecasting and at-risk rules — pure, deterministic, integer paise.

No database access: routers load tenant-scoped rows and pass them in, so every aggregation is
testable against fixtures (blueprint §10, Phase 6). Forecasts use simple statistical models and
are only trusted when they beat the naive "same as last month" baseline in a backtest (§5.2).
"""

import math
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from typing import Callable, Optional
from zoneinfo import ZoneInfo

from lib.receivables import WALK_IN_ID, balance_paise, format_inr, resolved_status

# What each customer segment is called on screen, in reports and to the AI. The stored values never change.
SEGMENT_LABELS = {'lead': 'Lead', 'retainer': 'Active Account', 'project': 'One-time Client', 'inactive': 'Inactive'}

IST = ZoneInfo('Asia/Kolkata')
ACTIVE_CUSTOMER_DAYS = 90


# ---------- months ----------

def month_key(value: date) -> str:
    return f'{value.year}-{value.month:02d}'


def shift_month(key: str, delta: int) -> str:
    year, month = (int(part) for part in key.split('-'))
    index = year * 12 + (month - 1) + delta
    return f'{index // 12}-{index % 12 + 1:02d}'


def month_range(end_key: str, count: int) -> list[str]:
    return [shift_month(end_key, offset) for offset in range(-(count - 1), 1)]


def months_between(start_key: str, end_key: str) -> list[str]:
    keys, key = [], start_key
    while key <= end_key:
        keys.append(key)
        key = shift_month(key, 1)
    return keys


def fy_start(today: date) -> date:
    return date(today.year if today.month >= 4 else today.year - 1, 4, 1)


def fy_label(today: date) -> str:
    start = fy_start(today).year
    return f'FY {start}-{str(start + 1)[-2:]}'


def ist_date(timestamp: str) -> Optional[date]:
    try:
        parsed = datetime.fromisoformat(timestamp)
    except (TypeError, ValueError):
        return None
    return (parsed.astimezone(IST) if parsed.tzinfo else parsed).date()


def _billed(invoices: list[dict], today: date) -> list[dict]:
    """Invoices that count as billing: everything except unsent drafts."""
    return [invoice for invoice in invoices if resolved_status(invoice, today) != 'draft']


def _pct(part: float, whole: float) -> Optional[float]:
    return round(part / whole * 100, 1) if whole else None


# ---------- aggregations ----------

def monthly_series(invoices: list[dict], expenses: list[dict], customers: list[dict], today: date, months: int) -> list[dict]:
    """Billed (by issue month), collected (by payment date), expenses and new customers per month.
    The window ends with the current, partial month; previous_year_billed is the same month a year earlier."""
    billed, collected, spent, new_customers = defaultdict(int), defaultdict(int), defaultdict(int), Counter()
    for invoice in _billed(invoices, today):
        billed[invoice['issue_date'][:7]] += invoice['total_paise']
        for payment in invoice.get('payments') or []:
            collected[payment['received_on'][:7]] += payment['amount_paise']
    for expense in expenses:
        spent[expense['date'][:7]] += expense['amount_paise']
    for customer in customers:
        created = ist_date(customer.get('created_at', ''))
        if created:
            new_customers[month_key(created)] += 1
    current = month_key(today)
    return [
        {
            'month': key, 'billed_paise': billed[key], 'collected_paise': collected[key], 'expenses_paise': spent[key],
            'previous_year_billed_paise': billed[shift_month(key, -12)], 'new_customers': new_customers[key], 'partial': key == current,
        }
        for key in month_range(current, months)
    ]


def kpis(invoices: list[dict], customers: list[dict], series: list[dict], today: date) -> dict:
    billed = _billed(invoices, today)
    start = fy_start(today)
    try:
        same_day_last_year = today.replace(year=today.year - 1)
    except ValueError:  # 29 February
        same_day_last_year = today - timedelta(days=365)
    prev_start = date(start.year - 1, 4, 1)
    fy_billed = sum(i['total_paise'] for i in billed if start.isoformat() <= i['issue_date'] <= today.isoformat())
    prev_billed = sum(i['total_paise'] for i in billed if prev_start.isoformat() <= i['issue_date'] <= same_day_last_year.isoformat())

    first_billing = min((i['issue_date'][:7] for i in billed), default=None)
    completed = [row for row in series if not row['partial'] and first_billing and row['month'] >= first_billing]
    window_start = series[0]['month'] if series else month_key(today)
    window_invoices = [i for i in billed if i['issue_date'][:7] >= window_start]
    window_total = sum(i['total_paise'] for i in window_invoices)

    active_cutoff = (today - timedelta(days=ACTIVE_CUSTOMER_DAYS)).isoformat()
    paid_days = []
    for invoice in billed:
        payments = invoice.get('payments') or []
        if payments and invoice['paid_paise'] >= invoice['total_paise']:
            settled = max(payment['received_on'] for payment in payments)
            paid_days.append(max((date.fromisoformat(settled) - date.fromisoformat(invoice['issue_date'])).days, 0))

    return {
        'fy_label': fy_label(today),
        'billed_fy_paise': fy_billed,
        'billed_prev_fy_same_period_paise': prev_billed,
        'growth_pct': _pct(fy_billed - prev_billed, prev_billed),
        'avg_monthly_billed_paise': round(sum(row['billed_paise'] for row in completed) / len(completed)) if completed else None,
        'completed_months': len(completed),
        'window_billed_paise': window_total,
        'window_collected_paise': sum(i['paid_paise'] for i in window_invoices),
        'collection_rate_pct': _pct(sum(i['paid_paise'] for i in window_invoices), window_total),
        'avg_invoice_paise': round(window_total / len(window_invoices)) if window_invoices else None,
        'active_customers': len({i['customer_id'] for i in billed if i['issue_date'] >= active_cutoff and i['customer_id'] != WALK_IN_ID}),
        'leads': sum(1 for customer in customers if customer.get('segment') == 'lead'),
        'avg_days_to_pay': round(sum(paid_days) / len(paid_days), 1) if paid_days else None,
        'paid_invoices': len(paid_days),
    }


def top_customers(invoices: list[dict], today: date, since_month: str, limit: int = 5) -> list[dict]:
    rows: dict[str, dict] = {}
    for invoice in _billed(invoices, today):
        if invoice['issue_date'][:7] < since_month or invoice['customer_id'] == WALK_IN_ID:  # counter sales aren't one customer
            continue
        row = rows.setdefault(invoice['customer_id'], {
            'customer_id': invoice['customer_id'], 'name': invoice['customer_name'], 'billed_paise': 0,
            'outstanding_paise': 0, 'invoices': 0, 'last_invoice_date': invoice['issue_date'],
        })
        row['billed_paise'] += invoice['total_paise']
        row['outstanding_paise'] += max(balance_paise(invoice), 0)
        row['invoices'] += 1
        row['last_invoice_date'] = max(row['last_invoice_date'], invoice['issue_date'])
    return sorted(rows.values(), key=lambda row: (-row['billed_paise'], row['name']))[:limit]


def services(invoices: list[dict], today: date, since_month: str, limit: int = 6) -> list[dict]:
    """What's selling: taxable value per invoice-line description (case/space-insensitive)."""
    totals, names, counts = defaultdict(int), {}, Counter()
    for invoice in _billed(invoices, today):
        if invoice['issue_date'][:7] < since_month:
            continue
        for line in invoice.get('lines') or []:
            key = ' '.join(line['description'].lower().split())
            names.setdefault(key, ' '.join(line['description'].split()))
            totals[key] += line['taxable_paise']
            counts[key] += 1
    grand = sum(totals.values())
    ranked = sorted(totals, key=lambda key: (-totals[key], key))
    rows = [{'name': names[key], 'taxable_paise': totals[key], 'lines': counts[key]} for key in ranked[:limit]]
    rest = ranked[limit:]
    if rest:
        rows.append({'name': 'Other', 'taxable_paise': sum(totals[key] for key in rest), 'lines': sum(counts[key] for key in rest)})
    for row in rows:
        row['share_pct'] = _pct(row['taxable_paise'], grand) or 0.0
    return rows


def lead_sources(customers: list[dict], invoices: list[dict], today: date) -> list[dict]:
    paying = {invoice['customer_id'] for invoice in _billed(invoices, today)}
    groups: dict[str, list[str]] = defaultdict(list)
    for customer in customers:
        groups[(customer.get('source') or '').strip() or 'Not recorded'].append(customer['id'])
    rows = [
        {'source': source, 'customers': len(ids), 'paying': sum(1 for cid in ids if cid in paying), 'conversion_pct': _pct(sum(1 for cid in ids if cid in paying), len(ids)) or 0.0}
        for source, ids in groups.items()
    ]
    return sorted(rows, key=lambda row: (-row['customers'], row['source']))


def segments(customers: list[dict]) -> dict:
    counts = Counter(customer.get('segment', 'lead') for customer in customers)
    return {key: counts[key] for key in ('retainer', 'project', 'lead', 'inactive')}


# ---------- forecasting ----------

def _mean(values: list[float]) -> float:
    return sum(values) / len(values)


def _flat(level: Callable[[list[float]], float]) -> Callable[[list[float], int], list[float]]:
    """Averages and the naive baseline forecast one level and hold it for the whole horizon."""
    return lambda history, steps: [level(history)] * steps


def _trend_path(history: list[float], steps: int) -> list[float]:
    """Least-squares line through up to six recent months, fitted once and extrapolated."""
    window = history[-6:]
    n = len(window)
    x_mean, y_mean = (n - 1) / 2, _mean(window)
    denominator = sum((x - x_mean) ** 2 for x in range(n))
    slope = sum((x - x_mean) * (y - y_mean) for x, y in enumerate(window)) / denominator if denominator else 0.0
    return [y_mean + slope * (n - 1 + step - x_mean) for step in range(1, steps + 1)]


def _seasonal_path(history: list[float], steps: int) -> list[float]:
    return [history[-12 + step - 1] for step in range(1, steps + 1)]


def _seasonal_adjusted_path(history: list[float], steps: int) -> list[float]:
    shift = _mean(history[-3:]) - _mean(history[-15:-12])
    return [value + shift for value in _seasonal_path(history, steps)]


# (key, name, minimum history, forecast path, plain-language description). Ordered simplest first:
# ties go to the simpler model. The backtest scores the first step of each path.
MODELS: list[tuple[str, str, int, Callable[[list[float], int], list[float]], str]] = [
    ('naive', 'Same as last month', 1, _flat(lambda h: h[-1]), 'Next month repeats the last completed month. This is the baseline every other method must beat.'),
    ('ma3', '3-month average', 3, _flat(lambda h: _mean(h[-3:])), 'Average of the last three completed months, which smooths out one-off spikes.'),
    ('ma6', '6-month average', 6, _flat(lambda h: _mean(h[-6:])), 'Average of the last six completed months, for steadier businesses.'),
    ('trend', '6-month trend line', 4, _trend_path, 'A straight line fitted through up to six recent months, continuing the current direction.'),
    ('seasonal', 'Same month last year', 12, _seasonal_path, 'Repeats what happened in the same month last year, for seasonal businesses.'),
    ('seasonal_adjusted', 'Last year, adjusted for growth', 15, _seasonal_adjusted_path, "Last year's same month, shifted by how much the recent three months grew year on year."),
]
MIN_FORECAST_MONTHS = 4
MAX_BACKTEST_MONTHS = 6
HORIZON = 3


def _percentile(values: list[float], q: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, max(0, math.ceil(q * len(ordered)) - 1))]


def forecast(series: list[dict], today: date) -> dict:
    """Backtest every eligible model on the most recent months, keep the lowest error, forecast 3 months."""
    current = month_key(today)
    first = next((row['month'] for row in series if row['billed_paise'] > 0), None)
    history_rows = [row for row in series if first and first <= row['month'] < current]
    values = [float(row['billed_paise']) for row in history_rows]
    n = len(values)
    base = {'history': [{'month': row['month'], 'billed_paise': row['billed_paise']} for row in history_rows], 'as_of': today.isoformat()}
    if n < MIN_FORECAST_MONTHS:
        return {**base, 'status': 'insufficient_data', 'message': f'Forecasts need at least {MIN_FORECAST_MONTHS} completed months of billing. You have {n}.',
                'forecast': [], 'method': None, 'backtest': None, 'candidates': []}

    test_len = min(MAX_BACKTEST_MONTHS, n - 3)
    first_test = n - test_len
    results = []
    for key, name, min_history, path, description in MODELS:
        if min_history > first_test:
            continue
        errors = [abs(path(values[:t], 1)[0] - values[t]) for t in range(first_test, n)]
        results.append({'key': key, 'name': name, 'description': description, 'path': path, 'errors': errors, 'mae': _mean(errors)})
    baseline = results[0]
    best = min(results, key=lambda row: row['mae'])  # min() keeps the first (simplest) model on ties

    spread = _percentile(best['errors'], 0.8) if len(best['errors']) >= 3 else max(best['errors'])
    points = []
    for step, raw in enumerate(best['path'](values, HORIZON), start=1):
        expected = max(raw, 0.0)
        band = max(spread, expected * 0.05) * math.sqrt(step)
        points.append({
            'month': shift_month(history_rows[-1]['month'], step),
            'expected_paise': int(round(expected / 100) * 100),
            'low_paise': int(round(max(expected - band, 0) / 100) * 100),
            'high_paise': int(round((expected + band) / 100) * 100),
        })
    improvement = _pct(baseline['mae'] - best['mae'], baseline['mae']) if best['key'] != 'naive' else 0.0
    return {
        **base, 'status': 'ok', 'message': None, 'forecast': points,
        'method': {'key': best['key'], 'name': best['name'], 'description': best['description']},
        'backtest': {'months_tested': test_len, 'model_mae_paise': int(round(best['mae'])), 'baseline_mae_paise': int(round(baseline['mae'])), 'improvement_pct': improvement or 0.0},
        'candidates': [{'key': row['key'], 'name': row['name'], 'mae_paise': int(round(row['mae']))} for row in results],
    }


# ---------- at-risk customers (rules, not models) ----------

def at_risk(customers: list[dict], invoices: list[dict], today: date, limit: int = 20) -> list[dict]:
    by_customer: dict[str, list[dict]] = defaultdict(list)
    for invoice in _billed(invoices, today):
        by_customer[invoice['customer_id']].append(invoice)
    rows = []
    for customer in customers:
        segment = customer.get('segment', 'lead')
        if segment == 'inactive':
            continue
        reasons, high = [], False
        mine = by_customer.get(customer['id'], [])
        overdue = [i for i in mine if resolved_status(i, today) == 'overdue']
        overdue_paise = sum(balance_paise(i) for i in overdue)
        if overdue:
            oldest = max((today - date.fromisoformat(i['due_date'])).days for i in overdue)
            reasons.append(f'{format_inr(overdue_paise)} overdue, oldest by {oldest} day{"" if oldest == 1 else "s"}')
            high = high or oldest > 30
        last_invoice = max((i['issue_date'] for i in mine), default=None)
        days_since = (today - date.fromisoformat(last_invoice)).days if last_invoice else None
        created = ist_date(customer.get('created_at', ''))
        age = (today - created).days if created else 0
        if segment == 'retainer':
            if days_since is None and age > 45:
                reasons.append('Active account has never been invoiced')
            elif days_since is not None and days_since > 45:
                reasons.append(f'No invoice in {days_since} days')
                high = high or days_since > 90
        elif segment == 'project' and days_since is not None and days_since > 120:
            reasons.append(f'No new work in {days_since} days')
        follow_up = customer.get('next_follow_up')
        if follow_up and follow_up < (today - timedelta(days=7)).isoformat():
            late = (today - date.fromisoformat(follow_up)).days
            reasons.append(f'Follow-up overdue by {late} days')
        if segment == 'lead' and age > 21 and (not follow_up or follow_up < today.isoformat()):
            reasons.append('Lead going cold — no upcoming follow-up')
        if not reasons:
            continue
        rows.append({
            'customer_id': customer['id'], 'name': customer['name'], 'segment': segment,
            'risk': 'high' if high or len(reasons) >= 3 else 'medium', 'reasons': reasons,
            'overdue_paise': overdue_paise, 'last_invoice_date': last_invoice, 'days_since_last_invoice': days_since,
            'next_follow_up': follow_up,
        })
    rows.sort(key=lambda row: (row['risk'] != 'high', -row['overdue_paise'], row['name']))
    return rows[:limit]
