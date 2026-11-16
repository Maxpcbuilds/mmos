"""Unit tests: every new business starts the 14-day Starter trial, moves to Free (₹0) when it ends without a paid
plan, and counter sales can go to "Walk-in customer". Pure functions only."""

from datetime import date, datetime, timedelta, timezone

from lib import analytics
from lib.billing import resolve, trial_document
from lib.plans import has_feature, limit_block, plan
from lib.receivables import WALK_IN_ID

NOW = datetime(2026, 11, 16, 10, 0, tzinfo=timezone.utc)


def _sub(**extra):
    return {'org_id': 'o1', 'plan': 'free', 'status': 'active', **extra}


def test_trial_is_always_14_days_of_starter():
    trial = trial_document('u1', NOW)
    assert trial == {'plan': 'starter', 'started_at': NOW.isoformat(), 'ends_at': (NOW + timedelta(days=14)).isoformat(), 'started_by': 'u1'}
    inside = resolve(_sub(status='trialing', trial=trial_document('u1', NOW - timedelta(days=13))), NOW)
    assert inside['phase'] == 'trial' and inside['plan'] == 'starter'


def test_trial_ends_on_free_with_the_basics():
    ended = resolve(_sub(status='trialing', trial=trial_document('u1', NOW - timedelta(days=15))), NOW)
    assert ended['phase'] == 'free' and ended['plan'] == 'free' and ended['trial_used'] is True
    free = plan('free')
    assert free['price_inr'] == 0 and free['name'] == 'Free'
    assert all(has_feature('free', key) for key in ('crm', 'invoicing', 'reminder_queue', 'pay_page', 'ai_business'))
    assert not has_feature('free', 'ai_specialists') and not has_feature('free', 'email_reminders')
    assert limit_block('free', 'customers', 24) is None and '25 customers' in limit_block('free', 'customers', 25)
    assert limit_block('free', 'invoices_per_month', 10) is not None


def _invoice(customer_id, name, total, issued='2026-11-02'):
    return {'customer_id': customer_id, 'customer_name': name, 'status': 'sent', 'issue_date': issued, 'due_date': issued,
            'total_paise': total, 'paid_paise': total, 'payments': [], 'lines': []}


def test_walk_in_sales_are_not_a_customer():
    invoices = [_invoice(WALK_IN_ID, 'Walk-in customer', 900_00), _invoice(WALK_IN_ID, 'Walk-in customer', 500_00), _invoice('c1', 'Asha Stores', 300_00)]
    top = analytics.top_customers(invoices, date(2026, 11, 16), '2026-01')
    assert [row['name'] for row in top] == ['Asha Stores']  # counter sales are many people, not one top customer
