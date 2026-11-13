"""Sales analytics — tenant-scoped reads only. All figures come from lib/analytics.py (pure code).

Available to finance roles (owner, admin, accountant). Staff have no finance access.
Plans: the 6-month summary (Overview figures) works on every plan; the 12-month view, top customers,
services, lead sources, the forecast and at-risk customers need the 'analytics' feature (Professional+).
"""

from fastapi import APIRouter, Depends, HTTPException, Query

from lib import analytics, entitlements
from lib.plans import has_feature
from lib.db import db
from lib.receivables import today_ist
from lib.tenancy import manage_finance
from models.analytics import AnalyticsSummary, AtRiskCustomer, ForecastOut

router = APIRouter(prefix='/analytics', tags=['analytics'])
FORECAST_HISTORY_MONTHS = 36
WINDOW_MONTHS = (6, 12)
INVOICE_FIELDS = {
    '_id': 0, 'customer_id': 1, 'customer_name': 1, 'status': 1, 'issue_date': 1, 'due_date': 1, 'total_paise': 1,
    'paid_paise': 1, 'payments.amount_paise': 1, 'payments.received_on': 1, 'lines.description': 1, 'lines.taxable_paise': 1,
}
CUSTOMER_FIELDS = {'_id': 0, 'id': 1, 'name': 1, 'segment': 1, 'source': 1, 'next_follow_up': 1, 'created_at': 1}


async def _invoices(org_id: str) -> list[dict]:
    return await db.invoices.find({'org_id': org_id}, INVOICE_FIELDS).to_list(None)


async def _customers(org_id: str) -> list[dict]:
    return await db.customers.find({'org_id': org_id}, CUSTOMER_FIELDS).to_list(None)


@router.get('/summary', response_model=AnalyticsSummary)
async def summary(months: int = Query(12), user: dict = Depends(manage_finance)):
    # Query strings arrive as text, which never matches Literal[6, 12]; validate the int explicitly.
    if months not in WINDOW_MONTHS:
        raise HTTPException(422, f'months must be one of {", ".join(map(str, WINDOW_MONTHS))}')
    plan_key = await entitlements.current_plan(user['org_id'])
    full = has_feature(plan_key, 'analytics')
    if months != 6 and not full:
        await entitlements.ensure_feature(user['org_id'], 'analytics', plan_key=plan_key)
    today = today_ist()
    invoices, customers = await _invoices(user['org_id']), await _customers(user['org_id'])
    expenses = await db.expenses.find({'org_id': user['org_id']}, {'_id': 0, 'date': 1, 'amount_paise': 1}).to_list(None)
    series = analytics.monthly_series(invoices, expenses, customers, today, months)
    since = series[0]['month']
    return {
        'as_of': today.isoformat(), 'months': series, 'kpis': analytics.kpis(invoices, customers, series, today),
        'top_customers': analytics.top_customers(invoices, today, since) if full else [], 'services': analytics.services(invoices, today, since) if full else [],
        'lead_sources': analytics.lead_sources(customers, invoices, today) if full else [], 'segments': analytics.segments(customers), 'full': full,
    }


@router.get('/forecast', response_model=ForecastOut)
async def forecast(user: dict = Depends(manage_finance)):
    await entitlements.ensure_feature(user['org_id'], 'analytics')
    today = today_ist()
    series = analytics.monthly_series(await _invoices(user['org_id']), [], [], today, FORECAST_HISTORY_MONTHS)
    return analytics.forecast(series, today)


@router.get('/at-risk', response_model=list[AtRiskCustomer])
async def at_risk(user: dict = Depends(manage_finance)):
    await entitlements.ensure_feature(user['org_id'], 'analytics')
    today = today_ist()
    return analytics.at_risk(await _customers(user['org_id']), await _invoices(user['org_id']), today)
