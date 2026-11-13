"""Report library: profit & loss, GST summary, outstanding payments, sales and customers.

Read-only and tenant-scoped; figures come from lib/reports.py (pure code over the business's own
invoices, expenses and customers). Finance roles only (owner, admin, accountant). Every plan gets
these reports. CSV downloads open in Excel / Google Sheets; the screen view prints to PDF.
"""

from datetime import date, datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from lib import reports
from lib.db import db
from lib.receivables import today_ist
from lib.tenancy import manage_finance
from models.reports import PeriodKey, ReportKey, ReportOut

router = APIRouter(prefix='/reports', tags=['reports'])
LIMIT = 10000


async def _build(key: str, period_key: str, start: Optional[date], end: Optional[date], org_id: str) -> dict:
    today = today_ist()
    try:
        period = reports.period_range(period_key, today, start, end)
    except reports.PeriodError as exc:
        raise HTTPException(422, str(exc)) from exc
    org = await db.organizations.find_one({'id': org_id}, {'_id': 0, 'name': 1}) or {}
    invoices = await db.invoices.find({'org_id': org_id}, {'_id': 0, 'reminders': 0}).to_list(LIMIT)
    expenses = await db.expenses.find({'org_id': org_id}, {'_id': 0}).to_list(LIMIT) if key in ('pnl', 'gst') else []
    customers = await db.customers.find({'org_id': org_id}, {'_id': 0, 'id': 1, 'name': 1, 'segment': 1, 'created_at': 1}).to_list(LIMIT) if key == 'customers' else []
    report = reports.build(key, invoices=invoices, expenses=expenses, customers=customers, period=period, today=today)
    return {**report, 'business': org.get('name', ''), 'generated_at': datetime.now(timezone.utc).isoformat()}


@router.get('/{key}', response_model=ReportOut)
async def get_report(key: ReportKey, period: PeriodKey = Query('this_fy'), start: Optional[date] = None, end: Optional[date] = None,
                     user: dict = Depends(manage_finance)):
    return await _build(key, period, start, end, user['org_id'])


@router.get('/{key}/csv')
async def download_report(key: ReportKey, period: PeriodKey = Query('this_fy'), start: Optional[date] = None, end: Optional[date] = None,
                          user: dict = Depends(manage_finance)):
    report = await _build(key, period, start, end, user['org_id'])
    filename = f'{key}-{report["period"]["start"]}-to-{report["period"]["end"]}.csv'
    return Response(reports.to_csv(report, report['business']), media_type='text/csv; charset=utf-8',
                    headers={'Content-Disposition': f'attachment; filename="{filename}"', 'Cache-Control': 'no-store'})
