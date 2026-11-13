"""Plan catalog — the single source of truth for prices, limits and what each plan includes.

Served publicly by GET /api/v1/billing/plans so Landing, Register and Settings show the same offer.
Prices are monthly, in rupees, excluding GST; checkout amounts include 18% GST.
Feature values: True = included, False = not included, 'soon' = included once that phase ships.
"""

GST_RATE_PCT = 18
TRIAL_PLAN = 'starter'
TRIAL_DAYS = 14
PAST_DUE_GRACE_DAYS = 7
PAID_PLANS = ('starter', 'professional', 'business')

PLANS = [
    {'key': 'free', 'name': 'Free', 'price_inr': 0, 'tagline': 'Run the basics, free forever', 'popular': False,
     'limits': {'users': 1, 'customers': 25, 'invoices_per_month': 10, 'ai_requests_per_month': 25}},
    {'key': 'starter', 'name': 'Starter', 'price_inr': 299, 'tagline': 'For solo owners & freelancers', 'popular': False,
     'limits': {'users': 2, 'customers': 500, 'invoices_per_month': None, 'ai_requests_per_month': 300}},
    {'key': 'professional', 'name': 'Professional', 'price_inr': 599, 'tagline': 'For growing teams', 'popular': True,
     'limits': {'users': 5, 'customers': None, 'invoices_per_month': None, 'ai_requests_per_month': 1000}},
    {'key': 'business', 'name': 'Business', 'price_inr': 1199, 'tagline': 'For multi-team businesses', 'popular': False,
     'limits': {'users': 15, 'customers': None, 'invoices_per_month': None, 'ai_requests_per_month': 3000}},
]

# (key, label, {plan: value}) — one row of the comparison table.
FEATURES = [
    ('crm', 'Customers, leads & follow-ups', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('invoicing', 'GST invoices, payments & expenses', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('reminder_queue', 'Payment reminder queue (WhatsApp / email copy)', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('pay_page', 'Payment page for every invoice: UPI QR, bank details & "I\'ve paid"', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('ai_business', 'AI Business Manager', {'free': True, 'starter': True, 'professional': True, 'business': True}),
    ('ai_specialists', 'AI Finance & Customer Managers', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('ai_reminders', 'AI-drafted, fact-checked payment reminders', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('team_roles', 'Team roles (Admin, Staff, Accountant)', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('ai_sales', 'AI Sales Analyst', {'free': False, 'starter': False, 'professional': True, 'business': True}),
    ('analytics', 'Sales analytics, forecasts & at-risk customers', {'free': False, 'starter': False, 'professional': True, 'business': True}),
    ('priority_support', 'Priority support', {'free': False, 'starter': False, 'professional': False, 'business': True}),
    ('email_reminders', 'Automatic payment reminder & thank-you emails', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('online_payments', 'Online payments recorded automatically', {'free': False, 'starter': True, 'professional': True, 'business': True}),
    ('automations', 'Weekly business summary by email', {'free': False, 'starter': False, 'professional': True, 'business': True}),
    ('whatsapp', 'WhatsApp automation', {'free': False, 'starter': False, 'professional': False, 'business': 'soon'}),
    ('advanced_reports', 'Advanced reports', {'free': False, 'starter': False, 'professional': False, 'business': 'soon'}),
]

PLAN_KEYS = tuple(plan['key'] for plan in PLANS)
AI_REQUESTS = {plan['key']: plan['limits']['ai_requests_per_month'] for plan in PLANS}


def price_with_gst_paise(price_inr: int) -> int:
    return price_inr * 100 * (100 + GST_RATE_PCT) // 100


def has_feature(plan_key: str, feature: str) -> bool:
    """Entitlement check used by the server; 'soon' never counts as included."""
    return next(values for key, _, values in FEATURES if key == feature).get(plan_key) is True


def minimum_plan(feature: str) -> str:
    return next(p['key'] for p in PLANS if has_feature(p['key'], feature))


def plan(key: str) -> dict:
    return next(p for p in PLANS if p['key'] == key)


def catalog() -> dict:
    plans = []
    for p in PLANS:
        included = [label for _, label, values in FEATURES if values[p['key']] is True]
        soon = [label for _, label, values in FEATURES if values[p['key']] == 'soon']
        plans.append({
            **p, 'price_paise': p['price_inr'] * 100, 'price_with_gst_paise': price_with_gst_paise(p['price_inr']),
            'included': included, 'coming_soon': soon, 'trial_days': TRIAL_DAYS if p['key'] == TRIAL_PLAN else 0,
        })
    return {
        'plans': plans,
        'features': [{'key': key, 'label': label, 'values': values} for key, label, values in FEATURES],
        'gst_rate_pct': GST_RATE_PCT, 'trial_plan': TRIAL_PLAN, 'trial_days': TRIAL_DAYS, 'currency': 'INR',
    }
