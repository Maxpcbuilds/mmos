"""Plan catalog — the single source of truth for prices, limits and what each plan includes.

Served publicly by GET /api/v1/billing/plans so Landing, Register and Settings show the same offer.
Prices are monthly, in rupees. MAXIMUMOS has no GSTIN yet, so no GST is charged: the price is what a subscriber pays.
Once PLATFORM_GSTIN is set, 18% GST is added at checkout (create Razorpay plans with the new amounts first).
Feature values: True = included, False = not included, 'soon' = included once that phase ships.
"""

import os
from datetime import date, datetime, time, timedelta, timezone

GST_RATE_PCT = 18  # charged only once MAXIMUMOS is registered for GST
TRIAL_PLAN = 'starter'
TRIAL_DAYS = 14
# Launch offer: one free month of Starter or Professional (never Business), no card, until the end of
# LAUNCH_OFFER_LAST_DAY in India time. The server's LAUNCH_OFFER_ENDS (YYYY-MM-DD) moves that date; "off" ends
# the offer now. Afterwards the normal 14-day Starter trial returns. Still one free trial per business and person.
LAUNCH_OFFER_PLANS = ('starter', 'professional')
LAUNCH_OFFER_DAYS = 30
LAUNCH_OFFER_LAST_DAY = '2027-01-31'
TRIAL_AI_REQUESTS = 300  # AI requests a month during any free trial, so free months can't use up the shared AI quota
IST = timezone(timedelta(hours=5, minutes=30))
PAST_DUE_GRACE_DAYS = 7
PAID_PLANS = ('starter', 'professional', 'business')

PLANS = [
    {'key': 'free', 'name': 'Free', 'price_inr': 0, 'tagline': 'Run the basics, free forever', 'popular': False,
     'limits': {'users': 1, 'customers': 25, 'invoices_per_month': 10, 'ai_requests_per_month': 25, 'whatsapp_per_month': 0}},
    {'key': 'starter', 'name': 'Starter', 'price_inr': 299, 'tagline': 'For solo owners & freelancers', 'popular': False,
     'limits': {'users': 2, 'customers': 500, 'invoices_per_month': None, 'ai_requests_per_month': 300, 'whatsapp_per_month': 100}},
    {'key': 'professional', 'name': 'Professional', 'price_inr': 599, 'tagline': 'For growing teams', 'popular': True,
     'limits': {'users': 5, 'customers': None, 'invoices_per_month': None, 'ai_requests_per_month': 1000, 'whatsapp_per_month': 500}},
    {'key': 'business', 'name': 'Business', 'price_inr': 1199, 'tagline': 'For multi-team businesses', 'popular': False,
     'limits': {'users': 15, 'customers': None, 'invoices_per_month': None, 'ai_requests_per_month': 3000, 'whatsapp_per_month': 2000}},
]

# (key, label, {plan: value}) — one row of the comparison table.
FEATURES = [
    ('crm', 'Customers, leads & follow-ups', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('invoicing', 'GST invoices, payments & expenses', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('reminder_queue', 'Payment reminders ready to send on WhatsApp or email', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('pay_page', 'Payment page for every invoice: UPI QR, bank details & "I\'ve paid"', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('ai_business', 'AI Business Manager', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('ai_specialists', 'AI Finance & Customer Managers', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('ai_reminders', 'AI-drafted, fact-checked payment reminders', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('team_roles', 'Team roles (Admin, Staff, Accountant)', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('ai_sales', 'AI Sales Analyst', {'free': False, 'starter': False, 'professional': True, 'business': True}),
    ('analytics', 'Sales analytics, forecasts & at-risk customers', {'free': False, 'starter': False, 'professional': True, 'business': True}),
    ('priority_support', 'Priority support', {'free': False, 'starter': False, 'professional': False, 'business': True}),
    ('email_reminders', 'Automatic payment reminder & thank-you emails', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('whatsapp_reminders', 'Automatic payment reminders on WhatsApp, from your own number', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('online_payments', 'Online payments recorded automatically', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('automations', 'Weekly business summary by email', {'free': False, 'starter': False, 'professional': True, 'business': True}),
]
# Only list what works today. A 'soon' row is a promise to paying customers, so add one only when it is close to
# shipping. Advanced reports were removed for launch. WhatsApp reminders are listed only once WhatsApp is set up
# on the server (catalog(whatsapp=...)), because they need MAXIMUMOS approved as a Meta Tech Provider first.
WHATSAPP_FEATURES = frozenset({'whatsapp_reminders'})

PLAN_KEYS = tuple(plan['key'] for plan in PLANS)
AI_REQUESTS = {plan['key']: plan['limits']['ai_requests_per_month'] for plan in PLANS}


def gst_rate_pct(env=os.environ) -> int:
    """GST on plan prices: none until MAXIMUMOS has a GSTIN, because an unregistered business can't charge it."""
    return GST_RATE_PCT if (env.get('PLATFORM_GSTIN') or '').strip() else 0


def price_with_gst_paise(price_inr: int, env=os.environ) -> int:
    """What a subscriber pays per month: the price, plus GST only once MAXIMUMOS is registered."""
    return price_inr * 100 * (100 + gst_rate_pct(env)) // 100


def launch_offer(env=os.environ, now: datetime | None = None) -> dict | None:
    """The launch offer while it runs, else None."""
    raw = (env.get('LAUNCH_OFFER_ENDS') or LAUNCH_OFFER_LAST_DAY).strip()
    try:
        last_day = date.fromisoformat(raw)
    except ValueError:  # "off", or a typo: no offer rather than a wrong date
        return None
    ends = datetime.combine(last_day + timedelta(days=1), time(), IST)
    if (now or datetime.now(timezone.utc)) >= ends:
        return None
    return {'plans': list(LAUNCH_OFFER_PLANS), 'days': LAUNCH_OFFER_DAYS, 'last_day': last_day.isoformat(), 'ends_at': ends.isoformat(),
            'ai_requests': TRIAL_AI_REQUESTS}


def trial_terms(env=os.environ, now: datetime | None = None) -> dict:
    """Which plans can start a free trial right now, and for how many days."""
    offer = launch_offer(env, now)
    if offer:
        return {'plans': offer['plans'], 'days': offer['days'], 'offer': offer}
    return {'plans': [TRIAL_PLAN], 'days': TRIAL_DAYS, 'offer': None}


def limits_for(plan_key: str, phase: str) -> dict:
    """A plan's limits for a business in `phase`: a free trial gets at most TRIAL_AI_REQUESTS AI requests."""
    limits = dict(plan(plan_key)['limits'])
    if phase == 'trial':
        limits['ai_requests_per_month'] = min(limits['ai_requests_per_month'], TRIAL_AI_REQUESTS)
    return limits


def has_feature(plan_key: str, feature: str) -> bool:
    """Entitlement check used by the server; 'soon' never counts as included."""
    return next(values for key, _, values in FEATURES if key == feature).get(plan_key) is True


def minimum_plan(feature: str) -> str:
    return next(p['key'] for p in PLANS if has_feature(p['key'], feature))


def plan(key: str) -> dict:
    return next(p for p in PLANS if p['key'] == key)


def catalog(*, whatsapp: bool = True, env=os.environ, now: datetime | None = None) -> dict:
    """whatsapp=False hides WhatsApp reminders (and their monthly allowance) while the server can't send them."""
    terms = trial_terms(env, now)
    features = [row for row in FEATURES if whatsapp or row[0] not in WHATSAPP_FEATURES]
    plans = []
    for p in PLANS:
        included = [label for _, label, values in features if values[p['key']] is True]
        soon = [label for _, label, values in features if values[p['key']] == 'soon']
        p = {**p, 'limits': {**p['limits'], 'whatsapp_per_month': p['limits']['whatsapp_per_month'] if whatsapp else 0}}
        plans.append({
            **p, 'price_paise': p['price_inr'] * 100, 'price_with_gst_paise': price_with_gst_paise(p['price_inr'], env),
            'included': included, 'coming_soon': soon, 'trial_days': terms['days'] if p['key'] in terms['plans'] else 0,
        })
    return {
        'plans': plans,
        'features': [{'key': key, 'label': label, 'values': values} for key, label, values in features],
        'whatsapp_available': whatsapp,
        'gst_rate_pct': gst_rate_pct(env), 'trial_plan': terms['plans'][0], 'trial_plans': terms['plans'], 'trial_days': terms['days'],
        'trial_ai_requests': TRIAL_AI_REQUESTS, 'launch_offer': terms['offer'], 'currency': 'INR',
    }


# ---------- entitlement messages (pure; used by lib/entitlements.py) ----------

LIMIT_KEYS = ('users', 'customers', 'invoices_per_month')
LIMIT_NOUNS = {'users': 'team members', 'customers': 'customers', 'invoices_per_month': 'invoices this month'}
# feature -> (subject, verb) so messages read naturally ("... are part of", "... is part of").
FEATURE_NOUNS = {
    'analytics': ('Sales analytics, forecasts and at-risk customers', 'are'), 'ai_specialists': ('The AI Finance and Customer Managers', 'are'),
    'ai_sales': ('The AI Sales Analyst', 'is'), 'ai_reminders': ('AI-drafted payment reminders', 'are'), 'team_roles': ('Team members', 'are'),
    'email_reminders': ('Automatic reminder emails', 'are'), 'whatsapp_reminders': ('Automatic WhatsApp reminders', 'are'), 'automations': ('The weekly business summary', 'is'), 'online_payments': ('Online payments', 'are'),
}


def limit_of(plan_key: str, kind: str):
    return plan(plan_key)['limits'][kind]


def next_plan_with_more(plan_key: str, kind: str):
    """The cheapest plan that allows more of `kind` than plan_key does, or None."""
    current = limit_of(plan_key, kind)
    for p in PLANS:
        value = p['limits'][kind]
        if p['price_inr'] > plan(plan_key)['price_inr'] and (value is None or (current is not None and value > current)):
            return p['key']
    return None


def limit_block(plan_key: str, kind: str, used: int, adding: int = 1):
    """A friendly reason this business can't add `adding` more of `kind`, or None when it can.

    Existing data is never touched: a business over its limit after a downgrade keeps everything
    and only stops adding new items until it is back under the limit or upgrades.
    """
    limit = limit_of(plan_key, kind)
    if limit is None or used + adding <= limit:
        return None
    noun = LIMIT_NOUNS[kind]
    better = next_plan_with_more(plan_key, kind)
    upgrade = f' Upgrade to {plan(better)["name"]} in Settings → Plan & billing to add more.' if better else ''
    return f'The {plan(plan_key)["name"]} plan includes up to {limit} {noun}, and this business has {used}.{upgrade}'


def feature_block(plan_key: str, feature: str):
    """Why the current plan can't use `feature`, or None when it can."""
    if has_feature(plan_key, feature):
        return None
    noun, verb = FEATURE_NOUNS.get(feature) or (next(label for key, label, _ in FEATURES if key == feature), 'is')
    try:
        needed = plan(minimum_plan(feature))['name']
    except StopIteration:
        return f'{noun} {verb} coming soon.'
    return f'{noun} {verb} part of the {needed} plan. Upgrade in Settings → Plan & billing.'
