"""Unit tests: plan catalog, the trial/autopay/paid state machine, webhook transitions and
Razorpay signature checks. Pure functions only — no server, database or network."""

import hashlib
import hmac
from datetime import datetime, timedelta, timezone

from lib.billing import resolve, trial_blocker, trial_document, webhook_update
from lib.plans import AI_REQUESTS, FEATURES, PLANS, TRIAL_DAYS, TRIAL_PLAN, catalog, gst_rate_pct, price_with_gst_paise
from lib.razorpay import RazorpayGateway

NOW = datetime(2026, 11, 12, 10, 0, tzinfo=timezone.utc)
NO_GSTIN: dict = {}
GSTIN = {'PLATFORM_GSTIN': '33ABCDE1234F1Z5'}
iso = lambda dt: dt.isoformat()  # noqa: E731


def _trial(started_days_ago=0, autopay=None, status='trialing'):
    sub = {'org_id': 'o1', 'plan': 'free', 'status': status, 'trial': trial_document('u1', NOW - timedelta(days=started_days_ago))}
    if autopay:
        sub['autopay'] = autopay
    return sub


# ---------- catalog ----------

def test_catalog_prices_limits_and_features():
    assert [p['key'] for p in PLANS] == ['free', 'starter', 'professional', 'business']
    # No GSTIN (today): no GST is charged, so the price is what a subscriber pays.
    assert gst_rate_pct(NO_GSTIN) == 0 and gst_rate_pct({'PLATFORM_GSTIN': '  '}) == 0
    assert [price_with_gst_paise(p, NO_GSTIN) for p in (0, 299, 599, 1199)] == [0, 29_900, 59_900, 119_900]
    # Once registered, 18% GST is added.
    assert gst_rate_pct(GSTIN) == 18
    assert [price_with_gst_paise(p, GSTIN) for p in (0, 299, 599, 1199)] == [0, 35_282, 70_682, 141_482]
    assert AI_REQUESTS == {'free': 25, 'starter': 300, 'professional': 1000, 'business': 3000}
    assert TRIAL_PLAN == 'starter' and TRIAL_DAYS == 14
    data = catalog(env=NO_GSTIN)
    assert [p['key'] for p in data['plans']] == ['free', 'starter', 'professional', 'business']
    assert [p['limits']['customers'] for p in data['plans']] == [25, 200, 800, None]
    free = data['plans'][0]
    assert free['price_inr'] == 0 and free['trial_days'] == 0 and free['limits']['invoices_per_month'] == 10
    assert data['trial_plan'] == 'starter' and data['trial_days'] == 14 and 'launch_offer' not in data
    starter = next(p for p in data['plans'] if p['key'] == 'starter')
    assert starter['trial_days'] == 14 and starter['price_with_gst_paise'] == 29_900 and data['gst_rate_pct'] == 0
    registered = catalog(env=GSTIN)
    assert registered['gst_rate_pct'] == 18 and next(p for p in registered['plans'] if p['key'] == 'starter')['price_with_gst_paise'] == 35_282
    assert 'AI Finance & Customer Managers' in starter['included'] and 'Sales analytics, forecasts & at-risk customers' not in starter['included']
    # Phase 8 shipped email reminders (Starter+) and the weekly summary (Professional+).
    assert 'Automatic payment reminder & thank-you emails' in starter['included'] and starter['coming_soon'] == []
    professional = next(p for p in data['plans'] if p['key'] == 'professional')
    business = next(p for p in data['plans'] if p['key'] == 'business')
    assert 'Weekly business summary by email' in professional['included'] and 'Weekly business summary by email' not in starter['included']
    # Nothing unfinished is advertised: no plan promises a "coming soon" feature (removed for launch).
    assert all(p['coming_soon'] == [] for p in data['plans']) and 'WhatsApp automation' not in business['included']
    assert all(p['trial_days'] == 0 for p in data['plans'] if p['key'] != 'starter')
    for _, _, values in FEATURES:  # every feature row covers every plan with a valid value
        assert set(values) == {'free', 'starter', 'professional', 'business'} and all(v in (True, False, 'soon') for v in values.values())
    # Higher plans never lose a feature a lower plan has.
    order = ['free', 'starter', 'professional', 'business']
    rank = {False: 0, 'soon': 1, True: 2}
    for _, label, values in FEATURES:
        assert [rank[values[k]] for k in order] == sorted(rank[values[k]] for k in order), label


# ---------- state machine ----------

def test_free_by_default_and_for_missing_records():
    assert resolve(None, NOW)['phase'] == 'free' and resolve({}, NOW)['plan'] == 'free'
    assert resolve({'plan': 'free', 'status': 'active'}, NOW)['trial_used'] is False


def test_trial_active_counts_down():
    state = resolve(_trial(0), NOW)
    assert state['plan'] == 'starter' and state['phase'] == 'trial' and state['trial_days_left'] == 14 and state['next_charge_at'] is None
    assert resolve(_trial(13), NOW)['trial_days_left'] == 1
    assert resolve(_trial(10), NOW + timedelta(hours=1))['trial_days_left'] == 4  # ceil, never shows 0 while active


def test_trial_with_autopay_schedules_first_charge_at_trial_end():
    sub = _trial(5, autopay={'status': 'authorized', 'plan': 'starter'})
    state = resolve(sub, NOW)
    assert state['phase'] == 'trial' and state['next_charge_at'] == sub['trial']['ends_at']


def test_trial_end_without_autopay_drops_to_free():
    state = resolve(_trial(14), NOW + timedelta(minutes=1))
    assert state['plan'] == 'free' and state['phase'] == 'free' and state['trial_used'] and state['trial_days_left'] == 0
    assert resolve(_trial(15, autopay={'status': 'pending', 'plan': 'starter'}), NOW)['plan'] == 'free'
    assert resolve(_trial(15, autopay={'status': 'cancelled', 'plan': 'starter'}), NOW)['plan'] == 'free'


def test_trial_end_with_autopay_waits_three_days_for_the_charge():
    sub = _trial(15, autopay={'status': 'authorized', 'plan': 'starter'})
    assert resolve(sub, NOW)['phase'] == 'trial_converting' and resolve(sub, NOW)['plan'] == 'starter'
    assert resolve(sub, NOW + timedelta(days=3))['plan'] == 'free'


def test_paid_states():
    end = iso(NOW + timedelta(days=20))
    active = {'plan': 'professional', 'status': 'active', 'current_period_end': end}
    assert resolve(active, NOW)['phase'] == 'active' and resolve(active, NOW)['next_charge_at'] == end
    cancelled = {**active, 'status': 'cancelled', 'cancel_at_period_end': True}
    assert resolve(cancelled, NOW)['phase'] == 'cancelled' and resolve(cancelled, NOW)['plan'] == 'professional'
    assert resolve(cancelled, NOW + timedelta(days=21))['plan'] == 'free'
    past_due = {**active, 'status': 'past_due', 'grace_until': iso(NOW + timedelta(days=7))}
    assert resolve(past_due, NOW)['phase'] == 'past_due' and resolve(past_due, NOW + timedelta(days=8))['plan'] == 'free'
    ending = {**active, 'cancel_at_period_end': True, 'current_period_end': iso(NOW - timedelta(seconds=1))}
    assert resolve(ending, NOW)['plan'] == 'free'


def test_immediate_purchase_is_activating_until_webhook():
    sub = {'plan': 'free', 'status': 'active', 'autopay': {'status': 'authorized', 'plan': 'business', 'authorized_at': iso(NOW)}}
    assert resolve(sub, NOW)['phase'] == 'activating' and resolve(sub, NOW)['plan'] == 'free'
    assert resolve(sub, NOW + timedelta(days=3))['phase'] == 'free'


def test_trial_eligibility():
    assert trial_blocker({'plan': 'free', 'status': 'active'}, NOW, False) is None
    assert 'already used' in trial_blocker(_trial(20), NOW, False)
    assert 'another business' in trial_blocker({'plan': 'free', 'status': 'active'}, NOW, True)
    assert trial_blocker({'plan': 'business', 'status': 'active', 'current_period_end': iso(NOW + timedelta(days=5))}, NOW, False)


# ---------- webhook transitions ----------

def test_webhook_transitions():
    trialing = _trial(10, autopay={'status': 'pending', 'plan': 'starter', 'gateway_subscription_id': 'sub_1'})
    assert webhook_update(trialing, 'subscription.authenticated', {}, NOW) == {'autopay.status': 'authorized', 'autopay.authorized_at': iso(NOW)}
    start, end = int(NOW.timestamp()), int((NOW + timedelta(days=30)).timestamp())
    charged = webhook_update(trialing, 'subscription.charged', {'current_start': start, 'current_end': end}, NOW)
    assert charged['status'] == 'active' and charged['plan'] == 'starter' and charged['current_period_end'] == iso(NOW + timedelta(days=30))
    # A failed FIRST charge never earns grace: the trial just ends.
    assert webhook_update(trialing, 'subscription.pending', {}, NOW) == {'autopay.status': 'failed'}
    paid = {'plan': 'starter', 'status': 'active', 'current_period_end': iso(NOW), 'autopay': {'plan': 'starter'}}
    assert webhook_update(paid, 'subscription.halted', {}, NOW) == {'status': 'past_due', 'grace_until': iso(NOW + timedelta(days=7))}
    assert webhook_update(paid, 'subscription.cancelled', {}, NOW)['status'] == 'cancelled'
    assert webhook_update(trialing, 'subscription.cancelled', {}, NOW) == {'autopay.status': 'cancelled'}
    assert webhook_update(trialing, 'subscription.updated', {}, NOW) is None
    # Out-of-order delivery: an authentication event arriving after the user cancelled is ignored.
    cancelled_mandate = {**trialing, 'autopay': {**trialing['autopay'], 'status': 'cancelled'}}
    assert webhook_update(cancelled_mandate, 'subscription.authenticated', {}, NOW) is None
    # The full trial → charge journey resolves to an active paid plan.
    after = {**trialing, **{k: v for k, v in charged.items() if '.' not in k}, 'autopay': {**trialing['autopay'], 'status': 'authorized'}}
    assert resolve(after, NOW)['phase'] == 'active' and resolve(after, NOW)['plan'] == 'starter'


# ---------- Razorpay signatures ----------

ENV = {'RAZORPAY_KEY_ID': 'rzp_test_x', 'RAZORPAY_KEY_SECRET': 'secret-key', 'RAZORPAY_WEBHOOK_SECRET': 'hook-secret', 'RAZORPAY_PLAN_STARTER': 'plan_ABCDEFGHIJKLMN'}


def test_gateway_configuration():
    assert not RazorpayGateway({}).configured and not RazorpayGateway({}).plan_available('starter')
    gw = RazorpayGateway(ENV)
    assert gw.configured and gw.plan_available('starter') and not gw.plan_available('business')


def test_checkout_and_webhook_signatures():
    gw = RazorpayGateway(ENV)
    good = hmac.new(b'secret-key', b'pay_123|sub_456', hashlib.sha256).hexdigest()
    assert gw.checkout_signature_valid('pay_123', 'sub_456', good)
    assert not gw.checkout_signature_valid('pay_123', 'sub_999', good)  # bound to OUR stored subscription id
    assert not gw.checkout_signature_valid('pay_123', 'sub_456', '')
    body = b'{"event":"subscription.charged"}'
    sig = hmac.new(b'hook-secret', body, hashlib.sha256).hexdigest()
    assert gw.webhook_signature_valid(body, sig)
    assert not gw.webhook_signature_valid(body + b' ', sig) and not gw.webhook_signature_valid(body, '')
