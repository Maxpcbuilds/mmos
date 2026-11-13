"""Pure-logic tests for Phase 8: reminder stages, the schedule, weekly figures and email templates.

No database or network. Every template is run through the same safety checks lib.email applies
before any real send, so a template change that would be rejected in production fails here first.
"""

import os
from datetime import date, datetime, timezone

# lib.email reads these two settings at import; nothing else here needs the server environment.
os.environ.setdefault('EMERGENT_EMAIL_KEY', 'unit-test')
os.environ.setdefault('EMAIL_FROM_NAME', 'MAXIMUMOS')

import pytest  # noqa: E402

from lib import email_templates  # noqa: E402
from lib.automation_rules import PREFERENCES, STAGES, allowed_preferences, due_periods, last_week, mask_email, stage_for, summarise_week, week_key  # noqa: E402
from lib.email import _assert_safe_email, sender_name  # noqa: E402
from lib.plans import catalog, has_feature, minimum_plan  # noqa: E402
from lib.reminder_drafts import reminder_facts, template_reminder  # noqa: E402


@pytest.mark.parametrize('days,expected', [
    (-10, None), (-4, None), (-3, 'before_due'), (0, 'before_due'), (1, 'overdue_1'), (6, 'overdue_1'),
    (7, 'overdue_7'), (14, 'overdue_7'), (15, 'overdue_15'), (29, 'overdue_15'), (30, 'overdue_30'), (400, 'overdue_30'),
])
def test_reminder_stage_for_each_day(days, expected):
    stage = stage_for(days)
    assert (stage[1] if stage else None) == expected


def test_firm_tone_only_from_15_days():
    assert [s[3] for s in STAGES] == ['friendly', 'friendly', 'friendly', 'firm', 'firm']


def test_schedule_runs_at_nine_ist_and_weekly_on_monday():
    # 2026-11-16 is a Monday. 03:29 UTC = 08:59 IST, 03:30 UTC = 09:00 IST.
    assert due_periods(datetime(2026, 11, 16, 3, 29, tzinfo=timezone.utc)) == []
    assert due_periods(datetime(2026, 11, 16, 3, 30, tzinfo=timezone.utc)) == [('daily', '2026-11-16'), ('weekly', '2026-W47')]
    assert due_periods(datetime(2026, 11, 17, 12, 0, tzinfo=timezone.utc)) == [('daily', '2026-11-17')]
    # 20:00 UTC on Sunday is already Monday 01:30 IST: nothing yet.
    assert due_periods(datetime(2026, 11, 15, 20, 0, tzinfo=timezone.utc)) == []
    assert week_key(date(2026, 1, 1)) == '2026-W01'
    assert last_week(date(2026, 11, 16)) == (date(2026, 11, 9), date(2026, 11, 15))
    assert last_week(date(2026, 11, 18)) == (date(2026, 11, 9), date(2026, 11, 15))


def _invoice(number, issue, due, total, paid=0, status='sent', payments=()):
    return {'id': number, 'number': number, 'customer_id': 'c1', 'customer_name': 'Kaveri Organics', 'issue_date': issue, 'due_date': due,
            'status': status, 'total_paise': total, 'paid_paise': paid, 'cgst_paise': 0, 'sgst_paise': 0, 'igst_paise': 0, 'payments': list(payments)}


def test_weekly_figures_cover_last_week_only():
    start, end, today = date(2026, 11, 9), date(2026, 11, 15), date(2026, 11, 16)
    invoices = [
        _invoice('A', '2026-11-10', '2026-11-20', 100000),                                    # billed last week, not due
        _invoice('B', '2026-11-02', '2026-11-12', 50000, paid=20000,                          # partly paid last week, overdue now
                 payments=[{'amount_paise': 20000, 'received_on': '2026-11-14'}]),
        _invoice('C', '2026-10-01', '2026-10-15', 30000, paid=30000, status='paid',           # paid the week before: excluded
                 payments=[{'amount_paise': 30000, 'received_on': '2026-11-08'}]),
        _invoice('D', '2026-11-12', '2026-11-30', 99999, status='draft'),                     # drafts never count
    ]
    expenses = [{'date': '2026-11-09', 'amount_paise': 7000}, {'date': '2026-11-16', 'amount_paise': 99}]
    customers = [{'next_follow_up': '2026-11-18', 'segment': 'lead', 'created_at': '2026-11-11T05:00:00+00:00'},
                 {'next_follow_up': '2026-12-30', 'segment': 'retainer', 'created_at': '2026-01-01T00:00:00+00:00'},
                 {'next_follow_up': '2026-11-16', 'segment': 'inactive', 'created_at': '2026-11-15T00:00:00+00:00'}]
    week = summarise_week(invoices, expenses, customers, start, end, today)
    assert (week['billed_paise'], week['collected_paise'], week['expenses_paise']) == (100000, 20000, 7000)
    rows = dict(week['rows'])
    assert rows['Outstanding today'] == '₹1,300.00' and rows['Overdue today'] == '₹300.00 · 1 invoice'
    assert rows['New customers'] == '2' and week['follow_ups_due'] == 1
    assert week['overdue'] == [{'customer_name': 'Kaveri Organics', 'number': 'B', 'balance': '₹300.00', 'timing': '4 days overdue'}]


def _facts(days=7):
    item = {'days_overdue': days, 'contact_person': 'Arjun Mehta', 'customer_name': 'Pixel Kart <D2C> & Co', 'number': 'NPS/2026-27/0043',
            'balance_paise': 11800000, 'total_paise': 11800000, 'due_date': '2026-11-05'}
    return reminder_facts(item, '', 'kiran.store')


def test_payment_reminder_email_is_safe_escaped_and_has_unsubscribe():
    facts = _facts()
    subject, html = email_templates.payment_reminder(facts, 'overdue_7', template_reminder(facts, 'friendly'), contact_email='owner@kiran.store',
                                                     platform='MAXIMUMOS', unsubscribe_url='https://app.maximumos.test/unsubscribe?token=abc')
    _assert_safe_email(subject, html)  # would raise in production
    assert subject == 'Payment reminder: invoice NPS/2026-27/0043 is 7 days overdue'
    assert '₹1,18,000.00' in html and 'Hi Arjun,' in html and '<D2C>' not in html
    assert 'kiran.store' in html  # a business name that looks like a domain must not trip the link-text check
    assert 'mailto:owner@kiran.store' in html and 'unsubscribe?token=abc' in html
    assert '\n' not in subject and '\r' not in subject


def test_every_stage_subject_renders():
    for _, key, _, tone in STAGES:
        facts = _facts(-2 if key == 'before_due' else 31)
        subject, html = email_templates.payment_reminder(facts, key, template_reminder(facts, tone), contact_email='a@b.in', platform='MAXIMUMOS',
                                                         unsubscribe_url='https://x.test/unsubscribe?token=t')
        _assert_safe_email(subject, html)
        assert 'NPS/2026-27/0043' in subject and len(subject) <= 140


def test_weekly_trial_and_failed_payment_emails_are_safe():
    emails = [
        email_templates.weekly_summary(business='Sharma <Coaching>', recipient_name='Ananya', period_label='09/11/2026 – 15/11/2026',
                                       rows=[('Collected', '₹200.00')], overdue=[{'customer_name': 'B&B', 'number': 'B', 'balance': '₹1.00', 'timing': '4 days overdue'}],
                                       follow_ups_due=2, app_url='https://x.test/app/overview', platform='MAXIMUMOS', unsubscribe_url='https://x.test/unsubscribe?token=t'),
        email_templates.trial_ending(name='Ananya', business='Nimbus', plan_name='Starter', ends_on='26/11/2026', days_left=3,
                                     billing_url='https://x.test/app/settings?tab=billing', platform='MAXIMUMOS'),
        email_templates.payment_failed(name='Ananya', business='Nimbus', plan_name='Starter', access_until='30/11/2026',
                                       billing_url='https://x.test/app/settings?tab=billing', platform='MAXIMUMOS'),
    ]
    for subject, html in emails:
        _assert_safe_email(subject, html)
    assert 'Sharma &lt;Coaching&gt;' in emails[0][1] and 'B&amp;B' in emails[0][1]
    assert emails[1][0] == 'Your Starter trial for Nimbus ends in 3 days'


def test_sender_name_cannot_inject_headers():
    assert sender_name('Kiran Store\r\nBcc: evil@x.com') == 'Kiran Store Bcc: evil x.com'
    assert sender_name('') == 'MAXIMUMOS'


def test_preferences_follow_roles():
    assert set(allowed_preferences('staff')) == {'leads', 'follow_ups'}  # no money alerts for staff
    assert set(allowed_preferences('accountant')) == set(PREFERENCES)
    assert mask_email('ananya@nimbuspixel.in') == 'an****@nimbuspixel.in' and mask_email('a@b.in') == 'a*@b.in'


def test_plan_entitlements_for_automations():
    assert minimum_plan('email_reminders') == 'starter' and minimum_plan('automations') == 'professional'
    assert not has_feature('free', 'email_reminders') and has_feature('starter', 'email_reminders')
    assert not has_feature('starter', 'automations') and has_feature('business', 'automations')
    assert not has_feature('business', 'whatsapp')  # 'soon' is never an entitlement
    starter = next(p for p in catalog()['plans'] if p['key'] == 'starter')
    assert 'Automatic payment reminder & thank-you emails' in starter['included'] and 'Automatic payment reminder & thank-you emails' not in starter['coming_soon']
