from typing import Literal, Optional

from pydantic import BaseModel

from models.customer import Segment


class MonthPoint(BaseModel):
    month: str
    billed_paise: int
    collected_paise: int
    expenses_paise: int
    previous_year_billed_paise: int
    new_customers: int
    partial: bool


class AnalyticsKpis(BaseModel):
    fy_label: str
    billed_fy_paise: int
    billed_prev_fy_same_period_paise: int
    growth_pct: Optional[float] = None
    avg_monthly_billed_paise: Optional[int] = None
    completed_months: int
    window_billed_paise: int
    window_collected_paise: int
    collection_rate_pct: Optional[float] = None
    avg_invoice_paise: Optional[int] = None
    active_customers: int
    leads: int
    avg_days_to_pay: Optional[float] = None
    paid_invoices: int


class TopCustomer(BaseModel):
    customer_id: str
    name: str
    billed_paise: int
    outstanding_paise: int
    invoices: int
    last_invoice_date: str


class ServiceRow(BaseModel):
    name: str
    taxable_paise: int
    lines: int
    share_pct: float


class LeadSourceRow(BaseModel):
    source: str
    customers: int
    paying: int
    conversion_pct: float


class SegmentCounts(BaseModel):
    retainer: int
    project: int
    lead: int
    inactive: int


class AnalyticsSummary(BaseModel):
    as_of: str
    months: list[MonthPoint]
    kpis: AnalyticsKpis
    top_customers: list[TopCustomer]
    services: list[ServiceRow]
    lead_sources: list[LeadSourceRow]
    segments: SegmentCounts
    full: bool = True  # False on plans without Sales analytics: top customers, services and lead sources are left empty
    currency: Literal['INR'] = 'INR'


class HistoryPoint(BaseModel):
    month: str
    billed_paise: int


class ForecastPoint(BaseModel):
    month: str
    expected_paise: int
    low_paise: int
    high_paise: int


class ForecastMethod(BaseModel):
    key: str
    name: str
    description: str


class Backtest(BaseModel):
    months_tested: int
    model_mae_paise: int
    baseline_mae_paise: int
    improvement_pct: float


class CandidateScore(BaseModel):
    key: str
    name: str
    mae_paise: int


class ForecastOut(BaseModel):
    status: Literal['ok', 'insufficient_data']
    message: Optional[str] = None
    as_of: str
    history: list[HistoryPoint]
    forecast: list[ForecastPoint]
    method: Optional[ForecastMethod] = None
    backtest: Optional[Backtest] = None
    candidates: list[CandidateScore]


class AtRiskCustomer(BaseModel):
    customer_id: str
    name: str
    segment: Segment
    risk: Literal['high', 'medium']
    reasons: list[str]
    overdue_paise: int
    last_invoice_date: Optional[str] = None
    days_since_last_invoice: Optional[int] = None
    next_follow_up: Optional[str] = None
