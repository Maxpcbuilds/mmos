"""Unit tests: the launch offer (a free month of Starter or Professional, never Business) and the AI cap
during free trials. Pure functions only."""

from datetime import datetime, timedelta, timezone

from lib.billing import resolve, trial_document, trial_label
from lib.plans import catalog, launch_offer, limits_for, trial_terms

NOW = datetime(2026, 11, 16, 10, 0, tzinfo=timezone.utc)
DEFAULT: dict = {}  # no LAUNCH_OFFER_ENDS on the server: the date in lib/plans.py


def test_offer_runs_until_the_end_of_its_last_day_in_india():
    offer = launch_offer(DEFAULT, NOW)
    assert offer == {'plans': ['starter', 'professional'], 'days': 30, 'last_day': '2027-01-31', 'ends_at': '2027-02-01T00:00:00+05:30', 'ai_requests': 300}
    last_minute = datetime(2027, 1, 31, 18, 29, tzinfo=timezone.utc)  # 23:59 IST
    assert launch_offer(DEFAULT, last_minute) is not None
    assert launch_offer(DEFAULT, last_minute + timedelta(minutes=1)) is None


def test_offer_date_can_be_moved_or_switched_off():
    assert launch_offer({'LAUNCH_OFFER_ENDS': '2026-12-31'}, NOW)['last_day'] == '2026-12-31'
    assert launch_offer({'LAUNCH_OFFER_ENDS': '2026-11-15'}, NOW) is None  # already over
    assert launch_offer({'LAUNCH_OFFER_ENDS': 'off'}, NOW) is None
    assert launch_offer({'LAUNCH_OFFER_ENDS': '31/01/2027'}, NOW) is None  # a typo never invents a date
    assert launch_offer({'LAUNCH_OFFER_ENDS': ''}, NOW)['last_day'] == '2027-01-31'  # blank = the default date


def test_trial_terms_and_catalog_follow_the_offer():
    assert trial_terms(DEFAULT, NOW)['plans'] == ['starter', 'professional'] and trial_terms(DEFAULT, NOW)['days'] == 30
    after = datetime(2027, 2, 1, tzinfo=timezone.utc)
    assert trial_terms(DEFAULT, after) == {'plans': ['starter'], 'days': 14, 'offer': None}

    during = catalog(env=DEFAULT, now=NOW)
    assert {p['key']: p['trial_days'] for p in during['plans']} == {'free': 0, 'starter': 30, 'professional': 30, 'business': 0}
    assert during['trial_plan'] == 'starter' and during['trial_plans'] == ['starter', 'professional'] and during['launch_offer']['last_day'] == '2027-01-31'
    normal = catalog(env=DEFAULT, now=after)
    assert {p['key']: p['trial_days'] for p in normal['plans']} == {'free': 0, 'starter': 14, 'professional': 0, 'business': 0}
    assert normal['launch_offer'] is None and normal['trial_ai_requests'] == 300


def test_offer_trial_document_and_state():
    trial = trial_document('u1', NOW, 'professional', 30, offer='launch')
    assert trial == {'plan': 'professional', 'started_at': NOW.isoformat(), 'ends_at': (NOW + timedelta(days=30)).isoformat(), 'started_by': 'u1', 'offer': 'launch'}
    assert trial_label(trial) == '30-day Professional trial (launch offer)'
    assert trial_label(trial_document('u1', NOW)) == '14-day Starter trial'
    sub = {'org_id': 'o1', 'plan': 'free', 'status': 'trialing', 'trial': trial}
    state = resolve(sub, NOW + timedelta(days=10))
    assert state['plan'] == 'professional' and state['phase'] == 'trial' and state['trial_days_left'] == 20 and state['trial_days_total'] == 30
    assert resolve(sub, NOW + timedelta(days=31))['plan'] == 'free'  # no autopay: back to Free, nothing charged


def test_free_trials_get_at_most_300_ai_requests():
    assert limits_for('professional', 'trial')['ai_requests_per_month'] == 300
    assert limits_for('starter', 'trial')['ai_requests_per_month'] == 300
    assert limits_for('professional', 'active')['ai_requests_per_month'] == 1000  # paying: the full allowance
    assert limits_for('professional', 'trial_converting')['ai_requests_per_month'] == 1000  # autopay set, first charge on its way
    assert limits_for('professional', 'trial')['customers'] is None  # only the AI allowance changes
