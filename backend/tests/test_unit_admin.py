"""Pure rules for Phase 9 (admin console): authenticator codes, secret sealing, IP allow-list,
suspension paths, complimentary plans and platform metrics."""

import os
from datetime import date, datetime, timedelta, timezone

import pytest

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:1')
os.environ.setdefault('DB_NAME', 'unit')
os.environ.setdefault('JWT_SECRET', 'unit-test-secret-value')

from lib import admin_metrics, totp  # noqa: E402
from lib.billing import resolve  # noqa: E402

NOW = datetime(2026, 11, 13, 6, 0, tzinfo=timezone.utc)
RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'  # "12345678901234567890" (RFC 6238 SHA-1 seed)


# ---------- authenticator codes ----------

@pytest.mark.parametrize('seconds,code8', [(59, '94287082'), (1111111109, '07081804'), (1111111111, '14050471'), (1234567890, '89005924'), (2000000000, '69279037')])
def test_totp_matches_rfc_6238_vectors(seconds, code8):
    assert totp.code_at(RFC_SECRET, totp.step_for(seconds), digits=8) == code8


def test_totp_verify_window_and_replay():
    t = 1_800_000_000
    code = totp.code_at(RFC_SECRET, totp.step_for(t))
    step = totp.verify(RFC_SECRET, code, t)
    assert step == totp.step_for(t)
    assert totp.verify(RFC_SECRET, code, t + 30) == step  # one step of drift is fine
    assert totp.verify(RFC_SECRET, code, t + 61) is None  # too old
    assert totp.verify(RFC_SECRET, code, t, last_step=step) is None  # already used
    assert totp.verify(RFC_SECRET, f'{code[:3]} {code[3:]}', t) == step  # spaces ignored
    assert totp.verify(RFC_SECRET, '12345', t) is None and totp.verify(RFC_SECRET, '', t) is None


def test_new_secret_and_uri():
    secret = totp.new_secret()
    assert len(secret) == 32 and secret.isalnum() and secret.upper() == secret
    uri = totp.otpauth_uri(secret, 'founder@maximumos.in')
    assert uri.startswith('otpauth://totp/MAXIMUMOS%20Admin%3Afounder%40maximumos.in?secret=') and 'issuer=MAXIMUMOS%20Admin' in uri


def test_recovery_codes_are_single_format_and_normalised():
    codes = totp.new_recovery_codes()
    assert len(codes) == 8 and len(set(codes)) == 8 and all(len(c) == 11 and c[5] == '-' for c in codes)
    assert totp.hash_recovery(codes[0].upper().replace('-', ' ')) == totp.hash_recovery(codes[0])
    assert totp.normalise_recovery('short') == ''


# ---------- sealing & network rules ----------

def test_secretbox_round_trip_and_wrong_key():
    from lib import secretbox
    env = {'JWT_SECRET': 'x' * 40}
    sealed = secretbox.seal('ABCDEF', env)
    assert 'ABCDEF' not in sealed and secretbox.open_sealed(sealed, env) == 'ABCDEF'
    with pytest.raises(secretbox.SecretUnreadable):
        secretbox.open_sealed(sealed, {'JWT_SECRET': 'y' * 40})
    assert secretbox.open_sealed(secretbox.seal('Q', {'ADMIN_MFA_KEY': 'k' * 32}), {'ADMIN_MFA_KEY': 'k' * 32, 'JWT_SECRET': 'other'}) == 'Q'


def test_ip_allowlist():
    from lib.admin_auth import ip_allowed
    assert ip_allowed('1.2.3.4', {}) is True
    env = {'ADMIN_IP_ALLOWLIST': '203.0.113.0/24, 198.51.100.7'}
    assert ip_allowed('203.0.113.9', env) and ip_allowed('198.51.100.7', env)
    assert not ip_allowed('198.51.100.8', env) and not ip_allowed('unknown', env)
    assert not ip_allowed('1.2.3.4', {'ADMIN_IP_ALLOWLIST': 'garbage'})


def test_suspended_business_paths():
    from lib.security import suspended_path_allowed
    for path in ('/api/v1/auth/me', '/api/auth/logout', '/api/v1/organizations', '/api/v1/organizations/switch', '/api/v1/support/tickets', '/api/v1/support/tickets/x/reply'):
        assert suspended_path_allowed(path, 'GET' if path.endswith('/organizations') else 'POST')
    assert not suspended_path_allowed('/api/v1/organizations', 'POST')  # can't create a new business from a suspended one
    for path in ('/api/v1/customers', '/api/v1/finance/invoices', '/api/v1/billing/checkout', '/api/v1/reports/pnl', '/api/v1/supportx'):
        assert not suspended_path_allowed(path)


# ---------- complimentary plans ----------

def test_complimentary_plan_overrides_lower_plans_only_until_the_date():
    comp = {'plan': 'professional', 'until': (NOW + timedelta(days=10)).isoformat()}
    state = resolve({'plan': 'free', 'status': 'active', 'comp': comp}, NOW)
    assert state['plan'] == 'professional' and state['phase'] == 'complimentary' and state['base_plan'] == 'free' and state['comp_until'] == comp['until']
    assert resolve({'plan': 'free', 'status': 'active', 'comp': comp}, NOW + timedelta(days=11))['plan'] == 'free'
    business = {'plan': 'business', 'status': 'active', 'current_period_end': (NOW + timedelta(days=5)).isoformat(), 'comp': comp}
    assert resolve(business, NOW)['phase'] == 'active' and resolve(business, NOW)['plan'] == 'business'  # never a downgrade
    plain = resolve(None, NOW)
    assert plain['base_phase'] == 'free' and plain['comp_until'] is None


# ---------- platform metrics ----------

def _paid(org, plan, **extra):
    return {'org_id': org, 'plan': plan, 'status': 'active', 'current_period_start': (NOW - timedelta(days=5)).isoformat(),
            'current_period_end': (NOW + timedelta(days=25)).isoformat(), **extra}


def test_subscription_summary_mrr_and_mix():
    subs = [
        _paid('a', 'starter'), _paid('b', 'professional'),
        {**_paid('c', 'business'), 'status': 'cancelled', 'cancel_at_period_end': True},
        {**_paid('d', 'starter'), 'status': 'past_due', 'grace_until': (NOW + timedelta(days=3)).isoformat()},
        {'org_id': 'e', 'plan': 'free', 'status': 'trialing', 'trial': {'plan': 'starter', 'started_at': NOW.isoformat(), 'ends_at': (NOW + timedelta(days=14)).isoformat()}},
        {'org_id': 'f', 'plan': 'free', 'status': 'active', 'comp': {'plan': 'business', 'until': (NOW + timedelta(days=30)).isoformat()}},
    ]
    s = admin_metrics.subscription_summary(subs, ['a', 'b', 'c', 'd', 'e', 'f', 'g'], NOW)
    assert s['mrr_paise'] == (299 + 599 + 1199 + 299) * 100 and s['arr_paise'] == s['mrr_paise'] * 12
    assert s['mrr_cancelling_paise'] == 119900 and s['paying'] == 4
    assert s['plan_mix'] == {'free': 1, 'trial': 1, 'complimentary': 1, 'starter': 2, 'professional': 1, 'business': 1}
    assert s['paying_by_plan'] == {'starter': 2, 'professional': 1, 'business': 1}


def test_churn_and_trial_conversion():
    lapsed = {'org_id': 'x', 'plan': 'starter', 'status': 'cancelled', 'current_period_end': (NOW - timedelta(days=3)).isoformat()}
    old = {'org_id': 'y', 'plan': 'starter', 'status': 'cancelled', 'current_period_end': (NOW - timedelta(days=60)).isoformat()}
    assert admin_metrics.churn_30d_pct([_paid('a', 'starter'), _paid('b', 'starter'), _paid('c', 'starter'), lapsed, old], NOW) == 25.0
    assert admin_metrics.churn_30d_pct([], NOW) is None
    ended = (NOW - timedelta(days=6)).isoformat()
    trials = [{'org_id': 'p', 'trial': {'ends_at': ended}, 'last_payment': {'payment_id': 'pay'}},
              {'org_id': 'q', 'trial': {'ends_at': ended}},
              {'org_id': 'r', 'trial': {'ends_at': (NOW + timedelta(days=20)).isoformat()}},  # a launch-offer month still running: not counted
              {'org_id': 's', 'trial': {'ends_at': (NOW - timedelta(days=120)).isoformat()}}]  # ended too long ago: not counted
    assert admin_metrics.trial_conversion_pct(trials, NOW) == 50.0


def test_revenue_by_month_and_weekly_signups():
    bills = [{'kind': 'invoice', 'issue_date': '2026-11-02', 'total_paise': 35282}, {'kind': 'credit_note', 'issue_date': '2026-11-05', 'total_paise': 10000},
             {'kind': 'invoice', 'issue_date': '2026-09-10', 'total_paise': 70682}, {'kind': 'invoice', 'issue_date': '2025-01-01', 'total_paise': 1}]
    rows = admin_metrics.revenue_by_month(bills, date(2026, 11, 13))
    assert [r['month'] for r in rows] == ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
    assert rows[-1]['net_paise'] == 25282 and rows[3]['collected_paise'] == 70682 and rows[-1]['label'] == 'Nov 26'
    weeks = admin_metrics.weekly_signups(['2026-11-12T10:00:00+00:00', '2026-11-09T00:30:00+05:30', '2026-11-08T20:00:00+00:00', None], date(2026, 11, 13), 2)
    assert [w['week'] for w in weeks] == ['2026-11-02', '2026-11-09'] and [w['count'] for w in weeks] == [0, 3]
