"""Phase 6 acceptance (blueprint §10): aggregation accuracy against hand-computed fixtures and a
forecast that only replaces the naive baseline when it beats it. Pure functions, no server."""

from datetime import date

from lib import analytics
from lib.analytics import shift_month

TODAY = date(2026, 11, 12)


def _inv(customer_id, issue, due, total, *, paid=0, status='sent', payments=(), lines=None, name=None):
    return {
        'customer_id': customer_id, 'customer_name': name or customer_id.upper(), 'status': status, 'issue_date': issue,
        'due_date': due, 'total_paise': total, 'paid_paise': paid,
        'payments': [{'amount_paise': amount, 'received_on': on} for amount, on in payments],
        'lines': lines or [{'description': 'Service', 'taxable_paise': total}],
    }


INVOICES = [
    _inv('c1', '2026-05-10', '2026-06-09', 100_000, paid=100_000, payments=[(100_000, '2026-05-20')], lines=[{'description': 'SEO Retainer', 'taxable_paise': 80_000}], name='Acme'),
    _inv('c1', '2026-10-01', '2026-10-31', 50_000, lines=[{'description': 'seo  retainer', 'taxable_paise': 40_000}], name='Acme'),
    _inv('c2', '2025-06-15', '2025-07-15', 60_000, paid=60_000, payments=[(60_000, '2025-07-15')], name='Bharat Tutors'),
    _inv('c2', '2025-12-01', '2026-01-01', 40_000, lines=[{'description': 'Website build', 'taxable_paise': 30_000}], name='Bharat Tutors'),
    _inv('c3', '2026-11-01', '2026-11-30', 999_999, status='draft', name='Chai Co'),
    _inv('c3', '2026-11-05', '2026-12-05', 30_000, paid=10_000, payments=[(10_000, '2026-11-10')], lines=[{'description': 'Logo', 'taxable_paise': 25_000}], name='Chai Co'),
]
CUSTOMERS = [
    {'id': 'c1', 'name': 'Acme', 'segment': 'retainer', 'source': 'Referral', 'created_at': '2025-05-01T10:00:00+00:00'},
    {'id': 'c2', 'name': 'Bharat Tutors', 'segment': 'project', 'source': 'Referral', 'created_at': '2025-05-02T10:00:00+00:00'},
    {'id': 'c3', 'name': 'Chai Co', 'segment': 'retainer', 'source': 'Instagram', 'next_follow_up': '2026-11-01', 'created_at': '2026-10-31T20:00:00+00:00'},
    {'id': 'c4', 'name': 'Dhruv Lead', 'segment': 'lead', 'source': '', 'created_at': '2026-09-01T05:00:00+00:00'},
    {'id': 'c5', 'name': 'Zed Old', 'segment': 'inactive', 'source': 'Referral', 'created_at': '2024-01-01T05:00:00+00:00'},
    {'id': 'c6', 'name': 'Ekam Retail', 'segment': 'retainer', 'source': 'Website', 'created_at': '2026-08-01T05:00:00+00:00'},
]
EXPENSES = [{'date': '2026-11-02', 'amount_paise': 7_000}, {'date': '2026-05-30', 'amount_paise': 3_000}]


def _series(months=12):
    return analytics.monthly_series(INVOICES, EXPENSES, CUSTOMERS, TODAY, months)


# ---------- aggregation accuracy ----------

def test_month_helpers():
    assert shift_month('2026-11', 2) == '2027-01' and shift_month('2026-01', -1) == '2025-12' and shift_month('2026-11', -12) == '2025-11'
    assert analytics.month_range('2026-02', 3) == ['2025-12', '2026-01', '2026-02']
    assert analytics.fy_label(date(2026, 3, 31)) == 'FY 2025-26' and analytics.fy_label(TODAY) == 'FY 2026-27'
    assert analytics.ist_date('2026-10-31T20:00:00+00:00') == date(2026, 11, 1)  # 01:30 IST next day


def test_monthly_series_buckets_exactly():
    series = {row['month']: row for row in _series()}
    assert list(series)[0] == '2025-12' and list(series)[-1] == '2026-11' and len(series) == 12
    assert series['2026-05']['billed_paise'] == 100_000 and series['2026-05']['collected_paise'] == 100_000 and series['2026-05']['expenses_paise'] == 3_000
    assert series['2026-11']['billed_paise'] == 30_000 and series['2026-11']['collected_paise'] == 10_000 and series['2026-11']['partial']
    assert series['2026-11']['expenses_paise'] == 7_000 and series['2026-11']['new_customers'] == 1  # c3 created 01/11 IST
    assert series['2026-06']['previous_year_billed_paise'] == 60_000
    assert series['2025-12']['billed_paise'] == 40_000 and not series['2025-12']['partial']
    assert sum(row['billed_paise'] for row in series.values()) == 220_000  # the draft is never counted


def test_kpis_against_hand_computed_values():
    k = analytics.kpis(INVOICES, CUSTOMERS, _series(), TODAY)
    assert k['billed_fy_paise'] == 180_000 and k['billed_prev_fy_same_period_paise'] == 60_000 and k['growth_pct'] == 200.0
    assert k['completed_months'] == 11 and k['avg_monthly_billed_paise'] == 17_273
    assert k['window_billed_paise'] == 220_000 and k['window_collected_paise'] == 110_000 and k['collection_rate_pct'] == 50.0
    assert k['avg_invoice_paise'] == 55_000 and k['active_customers'] == 2 and k['leads'] == 1
    assert k['avg_days_to_pay'] == 20.0 and k['paid_invoices'] == 2


def test_kpis_for_a_brand_new_business():
    k = analytics.kpis([], [], analytics.monthly_series([], [], [], TODAY, 6), TODAY)
    assert k['growth_pct'] is None and k['avg_monthly_billed_paise'] is None and k['collection_rate_pct'] is None and k['avg_days_to_pay'] is None


def test_top_customers_services_and_sources():
    top = analytics.top_customers(INVOICES, TODAY, '2025-12')
    assert [(t['customer_id'], t['billed_paise'], t['outstanding_paise'], t['invoices']) for t in top] == [('c1', 150_000, 50_000, 2), ('c2', 40_000, 40_000, 1), ('c3', 30_000, 20_000, 1)]
    assert top[0]['last_invoice_date'] == '2026-10-01'

    svc = analytics.services(INVOICES, TODAY, '2025-12', limit=2)
    assert [(s['name'], s['taxable_paise'], s['lines']) for s in svc] == [('SEO Retainer', 120_000, 2), ('Website build', 30_000, 1), ('Other', 25_000, 1)]
    assert [s['share_pct'] for s in svc] == [68.6, 17.1, 14.3]

    sources = analytics.lead_sources(CUSTOMERS, INVOICES, TODAY)
    assert [(s['source'], s['customers'], s['paying'], s['conversion_pct']) for s in sources] == [
        ('Referral', 3, 2, 66.7), ('Instagram', 1, 1, 100.0), ('Not recorded', 1, 0, 0.0), ('Website', 1, 0, 0.0)]
    assert analytics.segments(CUSTOMERS) == {'retainer': 3, 'project': 1, 'lead': 1, 'inactive': 1}


def test_at_risk_rules():
    rows = analytics.at_risk(CUSTOMERS, INVOICES, TODAY)
    assert [r['name'] for r in rows] == ['Bharat Tutors', 'Acme', 'Chai Co', 'Dhruv Lead', 'Ekam Retail']
    by_name = {r['name']: r for r in rows}
    assert by_name['Bharat Tutors']['risk'] == 'high' and by_name['Bharat Tutors']['reasons'] == ['₹400.00 overdue, oldest by 315 days', 'No new work in 346 days']
    assert by_name['Acme']['risk'] == 'medium' and by_name['Acme']['reasons'] == ['₹500.00 overdue, oldest by 12 days'] and by_name['Acme']['overdue_paise'] == 50_000
    assert by_name['Chai Co']['reasons'] == ['Follow-up overdue by 11 days']
    assert by_name['Dhruv Lead']['reasons'] == ['Lead going cold — no upcoming follow-up']
    assert by_name['Ekam Retail']['reasons'] == ['Retainer client has never been invoiced']
    assert 'Zed Old' not in by_name  # inactive customers are never flagged


# ---------- forecasting ----------

def _history(values, last='2026-10', leading_zeros=2):
    """Completed months ending at `last` (plus leading empty months and the partial current month)."""
    values = [0] * leading_zeros + list(values)
    start = shift_month(last, -(len(values) - 1))
    rows = [{'month': shift_month(start, i), 'billed_paise': v} for i, v in enumerate(values)]
    return rows + [{'month': shift_month(last, 1), 'billed_paise': 12_345}]


def test_insufficient_history_is_explicit():
    result = analytics.forecast(_history([100_000, 120_000, 110_000]), TODAY)
    assert result['status'] == 'insufficient_data' and 'You have 3' in result['message'] and result['forecast'] == []
    assert [h['month'] for h in result['history']] == ['2026-08', '2026-09', '2026-10']  # leading empty months dropped


def test_linear_growth_is_caught_by_trend_model():
    result = analytics.forecast(_history([100_000 + 10_000 * i for i in range(12)]), TODAY)
    assert result['status'] == 'ok' and result['method']['key'] == 'trend'
    assert result['backtest']['model_mae_paise'] == 0 and result['backtest']['baseline_mae_paise'] == 10_000 and result['backtest']['improvement_pct'] == 100.0
    assert [(p['month'], p['expected_paise']) for p in result['forecast']] == [('2026-11', 220_000), ('2026-12', 230_000), ('2027-01', 240_000)]


def test_noisy_flat_business_prefers_an_average():
    result = analytics.forecast(_history([100_000, 140_000] * 6), TODAY)
    assert result['method']['key'] == 'ma6'
    assert result['backtest']['baseline_mae_paise'] == 40_000 and result['backtest']['model_mae_paise'] == 20_000 and result['backtest']['improvement_pct'] == 50.0
    assert all(p['expected_paise'] == 120_000 for p in result['forecast'])


def test_seasonal_business_uses_last_year():
    pattern = [100, 120, 90, 150, 200, 180, 110, 100, 130, 160, 170, 140]
    result = analytics.forecast(_history([v * 1000 for v in (pattern * 3)[:30]]), TODAY)
    assert result['method']['key'] == 'seasonal' and result['backtest']['model_mae_paise'] == 0
    assert {c['key'] for c in result['candidates']} == {'naive', 'ma3', 'ma6', 'trend', 'seasonal', 'seasonal_adjusted'}


def test_naive_baseline_kept_when_nothing_beats_it():
    result = analytics.forecast(_history([100_000] * 4 + [300_000] * 6), TODAY)
    assert result['method']['key'] == 'naive' and result['backtest']['improvement_pct'] == 0.0
    assert all(p['expected_paise'] == 300_000 for p in result['forecast'])


def test_forecast_bands_are_ordered_and_non_negative():
    result = analytics.forecast(_history([50_000, 5_000, 80_000, 0, 60_000, 1_000, 90_000]), TODAY)
    for point in result['forecast']:
        assert 0 <= point['low_paise'] <= point['expected_paise'] <= point['high_paise']
        assert point['expected_paise'] % 100 == 0
    widths = [p['high_paise'] - p['low_paise'] for p in result['forecast']]
    assert widths[0] <= widths[1] <= widths[2]
