"""Pure rules for Phase 7 completion: plan limits, plan switching, refunds, subscription bills and reports."""

from datetime import date, datetime, timedelta, timezone

import pytest

from lib import bill_rules, reports
from lib.billing import (change_blocker, promotion_update, resolve, scheduled_switch_holds, switch_event_update, switch_kind,
                         unused_refund_paise)
from lib.plans import PLANS, feature_block, limit_block, next_plan_with_more, price_with_gst_paise

NOW = datetime(2026, 11, 13, 6, 0, tzinfo=timezone.utc)
PRICES = {p['key']: p['price_inr'] for p in PLANS}


# ---------- plan limits & features ----------

def test_limits_allow_until_full_and_name_the_next_plan():
    assert limit_block('free', 'customers', 24) is None
    reason = limit_block('free', 'customers', 25)
    assert '25 customers' in reason and 'Upgrade to Starter' in reason
    assert limit_block('starter', 'customers', 199) is None
    reason = limit_block('starter', 'customers', 200)
    assert '200 customers' in reason and 'Upgrade to Professional' in reason
    assert limit_block('professional', 'customers', 799) is None
    reason = limit_block('professional', 'customers', 800)
    assert '800 customers' in reason and 'Upgrade to Business' in reason
    assert limit_block('business', 'customers', 10_000) is None  # unlimited
    assert 'Upgrade' not in limit_block('business', 'users', 15)  # nothing bigger to offer
    assert limit_block('starter', 'users', 2, adding=0) is None  # re-inviting the same person
    assert next_plan_with_more('free', 'invoices_per_month') == 'starter'
    assert next_plan_with_more('starter', 'users') == 'professional'


def test_feature_messages_name_the_cheapest_plan():
    assert feature_block('professional', 'analytics') is None
    assert 'Professional plan' in feature_block('starter', 'analytics')
    assert feature_block('free', 'ai_specialists').startswith('The AI Finance and Customer Managers are part of the Starter plan')


# ---------- plan switching ----------

def _active(plan='starter', **extra):
    return {'org_id': 'o1', 'plan': plan, 'status': 'active', 'current_period_start': (NOW - timedelta(days=10)).isoformat(),
            'current_period_end': (NOW + timedelta(days=20)).isoformat(), 'cancel_at_period_end': False,
            'autopay': {'status': 'authorized', 'plan': plan, 'gateway_subscription_id': 'sub_old'}, **extra}


def test_switch_kind_upgrade_now_downgrade_later():
    state = resolve(_active('professional'), NOW)
    assert switch_kind(state, 'business', PRICES) == 'upgrade'
    assert switch_kind(state, 'starter', PRICES) == 'scheduled'
    cancelled = resolve({**_active('professional'), 'status': 'cancelled', 'cancel_at_period_end': True}, NOW)
    assert cancelled['phase'] == 'cancelled'
    assert switch_kind(cancelled, 'business', PRICES) == 'scheduled'  # after cancelling, a new plan starts at the period end


def test_change_blockers():
    sub = _active('starter')
    state = resolve(sub, NOW)
    assert change_blocker(sub, state, 'professional') is None
    assert "already on this plan" in change_blocker(sub, state, 'starter')
    pending = {**sub, 'switch': {'status': 'pending', 'plan': 'business', 'gateway_subscription_id': 'sub_new'}}
    assert 'already waiting' in change_blocker(pending, resolve(pending, NOW), 'professional')
    past_due = {**sub, 'status': 'past_due', 'grace_until': (NOW + timedelta(days=3)).isoformat()}
    assert 'overdue' in change_blocker(past_due, resolve(past_due, NOW), 'professional')
    free = resolve({'plan': 'free', 'status': 'active'}, NOW)
    assert 'Set up autopay' in change_blocker({'plan': 'free'}, free, 'starter')
    cancelled = {**sub, 'status': 'cancelled', 'cancel_at_period_end': True}
    assert change_blocker(cancelled, resolve(cancelled, NOW), 'starter') is None  # continuing the same plan is allowed


def test_unused_refund_is_pro_rata_and_never_negative():
    start, end = (NOW - timedelta(days=10)).isoformat(), (NOW + timedelta(days=20)).isoformat()
    assert unused_refund_paise(30000, start, end, NOW) == 20000
    assert unused_refund_paise(30000, start, end, NOW + timedelta(days=25)) == 0
    assert unused_refund_paise(30000, None, end, NOW) == 0
    assert unused_refund_paise(30000, end, start, NOW) == 0
    assert unused_refund_paise(30000, (NOW + timedelta(days=1)).isoformat(), (NOW + timedelta(days=31)).isoformat(), NOW) == 30000


def test_switch_events_promote_only_an_open_switch():
    sub = _active('starter', switch={'status': 'authorized', 'plan': 'professional', 'kind': 'upgrade', 'gateway': 'razorpay',
                                     'gateway_subscription_id': 'sub_new', 'created_at': NOW.isoformat()})
    entity = {'id': 'sub_new', 'current_start': int(NOW.timestamp()), 'current_end': int((NOW + timedelta(days=30)).timestamp())}
    update = switch_event_update(sub, 'subscription.charged', entity, NOW)
    assert update['plan'] == 'professional' and update['switch'] is None and update['status'] == 'active'
    assert update['autopay']['gateway_subscription_id'] == 'sub_new' and update['autopay']['status'] == 'authorized'
    assert update['current_period_end'].startswith((NOW + timedelta(days=30)).date().isoformat())
    assert switch_event_update(sub, 'subscription.halted', entity, NOW) == {'switch.status': 'failed', 'switch.failed_at': NOW.isoformat()}
    assert switch_event_update(sub, 'subscription.cancelled', entity, NOW) == {'switch.status': 'cancelled'}
    done = {**sub, 'switch': {**sub['switch'], 'status': 'cancelled'}}
    assert switch_event_update(done, 'subscription.charged', entity, NOW) is None
    assert promotion_update(sub, {}, NOW)['plan'] == 'professional'


def test_scheduled_switch_keeps_access_across_the_period_end():
    end = NOW - timedelta(hours=1)
    sub = {**_active('professional'), 'status': 'cancelled', 'cancel_at_period_end': True, 'current_period_end': end.isoformat(),
           'switch': {'status': 'authorized', 'plan': 'starter', 'kind': 'scheduled', 'starts_at': end.isoformat(), 'gateway_subscription_id': 'sub_new'}}
    assert scheduled_switch_holds(sub, NOW) == 'starter'
    state = resolve(sub, NOW)
    assert state['plan'] == 'starter' and state['phase'] == 'active'
    assert state['switch'] == {'plan': 'starter', 'kind': 'scheduled', 'status': 'authorized', 'starts_at': end.isoformat()}
    assert resolve(sub, NOW + timedelta(days=4))['plan'] == 'free'  # never charged → Free after the grace
    in_period = {**sub, 'current_period_end': (NOW + timedelta(days=5)).isoformat()}
    assert resolve(in_period, NOW)['plan'] == 'professional' and resolve(in_period, NOW)['phase'] == 'cancelled'


# ---------- subscription bills ----------

def test_gst_inclusive_split_and_place_of_supply():
    total = price_with_gst_paise(299, {'PLATFORM_GSTIN': '33ABCDE1234F1Z5'})  # GST applies only once registered
    assert total == 35282
    assert bill_rules.split_inclusive(total) == (29900, 5382)
    intra = bill_rules.tax_lines(total, registered=True, seller_state='33', buyer_state='33')
    assert (intra['cgst_paise'], intra['sgst_paise'], intra['igst_paise']) == (2691, 2691, 0) and intra['intra_state']
    inter = bill_rules.tax_lines(total, registered=True, seller_state='33', buyer_state='29')
    assert (inter['cgst_paise'], inter['igst_paise']) == (0, 5382) and not inter['intra_state']
    assert bill_rules.tax_lines(total, registered=True, seller_state='33', buyer_state='')['intra_state']
    receipt = bill_rules.tax_lines(total, registered=False, seller_state='', buyer_state='29')
    assert receipt['taxable_paise'] == total and receipt['igst_paise'] == 0 and receipt['rate_pct'] == 0
    for amount in (1, 99, 35282, 70682, 141482, 123457):
        taxable, tax = bill_rules.split_inclusive(amount)
        assert taxable + tax == amount and tax >= 0


def test_bill_numbers_fit_rule_46_and_series_differ():
    fy = bill_rules.financial_year(date(2026, 11, 13))
    assert fy == '2026-27' and bill_rules.financial_year(date(2027, 3, 31)) == '2026-27' and bill_rules.financial_year(date(2027, 4, 1)) == '2027-28'
    numbers = {bill_rules.bill_number(kind, tax, fy, 1) for kind in ('invoice', 'credit_note') for tax in (True, False)}
    assert len(numbers) == 4 and all(len(n) <= 16 for n in numbers)
    assert bill_rules.bill_number('invoice', True, fy, 99999) == 'MX/2026-27/99999'
    with pytest.raises(ValueError):
        bill_rules.bill_number('invoice', True, fy, 100000)
    assert bill_rules.title('invoice', False) == 'Payment receipt' and bill_rules.title('credit_note', True) == 'Credit note'


def test_credit_note_tax_scales_with_the_refund():
    original = {'total_paise': 70682, **bill_rules.tax_lines(70682, registered=True, seller_state='33', buyer_state='33')}
    note = bill_rules.proportional_tax(original, 35341)
    assert note['taxable_paise'] + note['cgst_paise'] + note['sgst_paise'] + note['igst_paise'] == 35341
    assert abs(note['cgst_paise'] - original['cgst_paise'] // 2) <= 1


def test_amount_in_words_uses_indian_numbering():
    assert bill_rules.amount_in_words(35282) == 'Rupees Three Hundred Fifty-Two and Eighty-Two Paise Only'
    assert bill_rules.amount_in_words(141482) == 'Rupees One Thousand Four Hundred Fourteen and Eighty-Two Paise Only'
    assert bill_rules.amount_in_words(12345678900) == 'Rupees Twelve Crore Thirty-Four Lakh Fifty-Six Thousand Seven Hundred Eighty-Nine Only'
    assert bill_rules.amount_in_words(0) == 'Rupees Zero Only'


# ---------- reports ----------

@pytest.mark.parametrize('today,key,start,end', [
    (date(2026, 11, 13), 'this_month', '2026-11-01', '2026-11-13'),
    (date(2026, 11, 13), 'last_month', '2026-10-01', '2026-10-31'),
    (date(2026, 3, 5), 'last_month', '2026-02-01', '2026-02-28'),
    (date(2026, 1, 1), 'last_month', '2025-12-01', '2025-12-31'),
    (date(2026, 11, 13), 'this_quarter', '2026-10-01', '2026-11-13'),
    (date(2026, 2, 10), 'this_quarter', '2026-01-01', '2026-02-10'),
    (date(2026, 4, 2), 'this_quarter', '2026-04-01', '2026-04-02'),
    (date(2026, 4, 2), 'last_quarter', '2026-01-01', '2026-03-31'),
    (date(2026, 1, 15), 'last_quarter', '2025-10-01', '2025-12-31'),
    (date(2026, 11, 13), 'this_fy', '2026-04-01', '2026-11-13'),
    (date(2026, 2, 13), 'this_fy', '2025-04-01', '2026-02-13'),
    (date(2026, 11, 13), 'last_fy', '2025-04-01', '2026-03-31'),
])
def test_periods(today, key, start, end):
    period = reports.period_range(key, today)
    assert (period['start'], period['end']) == (start, end)


def test_custom_period_validation():
    assert reports.period_range('custom', date(2026, 11, 13), date(2026, 1, 1), date(2026, 1, 31))['label'] == '01/01/2026 – 31/01/2026'
    for start, end in ((None, date(2026, 1, 1)), (date(2026, 2, 1), date(2026, 1, 1)), (date(2020, 1, 1), date(2026, 1, 1))):
        with pytest.raises(reports.PeriodError):
            reports.period_range('custom', date(2026, 11, 13), start, end)


def _invoice(number, customer, issue, due, subtotal, *, rate=18, intra=True, paid=0, status='sent', gstin=None, payments=()):
    tax = subtotal * rate // 100
    return {'id': number, 'number': number, 'customer_id': customer, 'customer_name': customer.title(), 'customer_gstin': gstin,
            'issue_date': issue, 'due_date': due, 'status': status, 'gst_enabled': True, 'intra_state': intra,
            'lines': [{'description': f'Service {number}', 'qty': 1, 'gst_rate': rate, 'taxable_paise': subtotal, 'tax_paise': tax}],
            'subtotal_paise': subtotal, 'cgst_paise': tax // 2 if intra else 0, 'sgst_paise': tax - tax // 2 if intra else 0,
            'igst_paise': 0 if intra else tax, 'round_off_paise': 0, 'total_paise': subtotal + tax, 'paid_paise': paid,
            'payments': [{'amount_paise': a, 'received_on': d} for a, d in payments]}


TODAY = date(2026, 11, 13)
INVOICES = [
    _invoice('A1', 'asha', '2026-11-02', '2026-11-30', 100000, gstin='33ABCDE1234F1Z5', paid=118000, payments=[(118000, '2026-11-05')]),
    _invoice('A2', 'bala', '2026-10-20', '2026-10-30', 50000, intra=False),
    _invoice('A3', 'asha', '2026-08-01', '2026-08-15', 20000, rate=5),
    _invoice('D1', 'bala', '2026-11-10', '2026-11-20', 99999, status='draft'),
]
EXPENSES = [{'date': '2026-11-03', 'category': 'Rent', 'amount_paise': 30000, 'gst_paise': 0},
            {'date': '2026-11-04', 'category': 'Software', 'amount_paise': 11800, 'gst_paise': 1800},
            {'date': '2026-09-01', 'category': 'Rent', 'amount_paise': 30000, 'gst_paise': 0}]


def test_profit_and_loss():
    report = reports.profit_and_loss(INVOICES, EXPENSES, reports.period_range('this_month', TODAY), TODAY)
    stats = {s['label']: s['value'] for s in report['summary']}
    assert stats['Sales (before GST)'] == 100000  # A1 only; the draft is excluded
    assert stats['Expenses (before GST credit)'] == 40000
    assert stats['Net profit'] == 60000 and stats['Profit margin'] == 60.0
    cash = report['sections'][2]['rows']
    assert cash == [['Money received from customers', 118000], ['Expenses paid (including GST)', 41800], ['Net cash', 76200]]


def test_gst_summary_splits_rates_types_and_b2b():
    report = reports.gst_summary(INVOICES, EXPENSES, reports.period_range('this_fy', TODAY), TODAY)
    stats = {s['label']: s['value'] for s in report['summary']}
    assert stats['Output GST'] == 18000 + 9000 + 1000 and stats['Input tax credit'] == 1800
    assert stats['Net GST payable'] == 28000 - 1800
    by_rate = {row[0]: row[1:] for row in report['sections'][0]['rows']}
    assert by_rate == {'5%': [20000, 1000], '18%': [150000, 27000]}
    by_type = dict((r[0], r[1]) for r in report['sections'][1]['rows'])
    assert by_type['IGST'] == 9000 and by_type['CGST'] + by_type['SGST / UTGST'] == 19000
    assert report['sections'][2]['rows'][0][:2] == ['B2B (customer has a GSTIN)', 1]


def test_outstanding_buckets_as_of_today():
    report = reports.outstanding(INVOICES, TODAY)
    buckets = {row[0]: row[1:] for row in report['sections'][0]['rows']}
    assert buckets['1–30 days overdue'] == [1, 59000]  # A2, 14 days overdue
    assert buckets['61–90 days overdue'] == [1, 21000]  # A3, 90 days overdue
    assert buckets['Not due yet'] == [0, 0]  # A1 is paid
    assert report['summary'][0]['value'] == 80000


def test_sales_and_customer_reports():
    sales = reports.sales(INVOICES, reports.period_range('this_fy', TODAY), TODAY)
    assert [row[0] for row in sales['sections'][0]['rows']] == ['Aug 2026', 'Oct 2026', 'Nov 2026']
    assert sales['summary'][0]['value'] == 170000 and sales['summary'][3]['value'] == 2
    customers = [{'id': 'asha', 'name': 'Asha', 'segment': 'retainer', 'created_at': '2026-11-01T00:00:00+00:00'},
                 {'id': 'bala', 'name': 'Bala', 'segment': 'project', 'created_at': '2025-01-01T00:00:00+00:00'}]
    report = reports.customers_report(customers, INVOICES, reports.period_range('this_month', TODAY), TODAY)
    stats = {s['label']: s['value'] for s in report['summary']}
    assert stats['New in this period'] == 1 and stats['Billed in this period'] == 1 and stats['Owed by customers'] == 80000
    first = report['sections'][1]['rows'][0]
    assert first[0] == 'Asha' and first[2] == 100000 and first[3] == 120000


def test_csv_is_excel_friendly_and_formula_safe():
    report = reports.sales([_invoice('X1', 'eve', '2026-11-02', '2026-11-30', 100)], reports.period_range('this_month', TODAY), TODAY)
    report['sections'][2]['rows'][0][0] = '=HYPERLINK("http://evil")'
    text = reports.to_csv(report, '@Acme')
    assert text.startswith('﻿')
    assert "'=HYPERLINK" in text and "'@Acme" in text
    assert 'Sales (before GST) (₹)' in text and '1.00' in text
