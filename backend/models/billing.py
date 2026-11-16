from typing import Literal, Optional, Union

from pydantic import BaseModel, Field

from models.auth import StrictInput

PlanKey = Literal['free', 'starter', 'professional', 'business']
PaidPlanKey = Literal['starter', 'professional', 'business']


class PlanLimits(BaseModel):
    users: int
    customers: Optional[int] = None
    invoices_per_month: Optional[int] = None
    ai_requests_per_month: int
    whatsapp_per_month: int = 0


class PlanOut(BaseModel):
    key: PlanKey
    name: str
    price_inr: int
    price_paise: int
    price_with_gst_paise: int
    tagline: str
    popular: bool
    limits: PlanLimits
    included: list[str]
    coming_soon: list[str]
    trial_days: int


class FeatureRow(BaseModel):
    key: str
    label: str
    values: dict[str, Union[bool, Literal['soon']]]


class LaunchOfferOut(BaseModel):
    plans: list[PaidPlanKey]
    days: int
    last_day: str
    ends_at: str
    ai_requests: int


class CatalogOut(BaseModel):
    plans: list[PlanOut]
    features: list[FeatureRow]
    gst_rate_pct: int
    trial_plan: PlanKey
    trial_plans: list[PaidPlanKey] = Field(default_factory=list)
    trial_days: int
    trial_ai_requests: int = 0
    launch_offer: Optional[LaunchOfferOut] = None
    currency: Literal['INR'] = 'INR'
    whatsapp_available: bool = False


class TrialIn(StrictInput):
    plan: Optional[PaidPlanKey] = None  # None = the default trial plan


class GatewayInfo(BaseModel):
    configured: bool
    plans_available: list[PaidPlanKey]


class HistoryEntry(BaseModel):
    at: str
    event: str
    detail: str = ''


class UsageRow(BaseModel):
    used: int
    limit: Optional[int] = None  # None = unlimited


class SwitchOut(BaseModel):
    plan: PaidPlanKey
    kind: Literal['upgrade', 'scheduled']
    status: Literal['pending', 'authorized', 'failed']
    starts_at: Optional[str] = None


class SubscriptionOut(BaseModel):
    plan: PlanKey
    plan_name: str
    phase: Literal['free', 'trial', 'trial_converting', 'activating', 'active', 'past_due', 'cancelled', 'complimentary']
    base_plan: Optional[PlanKey] = None
    base_phase: Optional[str] = None
    comp_until: Optional[str] = None
    limits: PlanLimits
    trial_plan: Optional[PlanKey] = None
    trial_ends_at: Optional[str] = None
    trial_days_left: Optional[int] = None
    trial_days_total: Optional[int] = None
    trial_used: bool
    autopay_status: Optional[Literal['pending', 'authorized', 'cancelled', 'failed']] = None
    autopay_plan: Optional[PaidPlanKey] = None
    next_charge_at: Optional[str] = None
    next_charge_paise: Optional[int] = None
    access_until: Optional[str] = None
    grace_until: Optional[str] = None
    cancel_at_period_end: bool
    can_manage: bool
    can_start_trial: bool
    trial_blocker: Optional[str] = None
    gateway: GatewayInfo
    history: list[HistoryEntry] = Field(default_factory=list)
    features: dict[str, bool] = Field(default_factory=dict)
    usage: dict[str, UsageRow] = Field(default_factory=dict)
    switch: Optional[SwitchOut] = None
    can_change_plan: bool = False


class CheckoutIn(StrictInput):
    plan: PaidPlanKey


class CheckoutOut(BaseModel):
    mode: Literal['razorpay', 'simulated']
    key_id: str
    subscription_id: str
    script_url: str
    name: str
    description: str
    prefill_name: str
    prefill_email: str
    first_charge_at: Optional[str] = None
    amount_paise: int


class CheckoutVerifyIn(StrictInput):
    razorpay_payment_id: str = Field(min_length=1, max_length=100)
    razorpay_subscription_id: str = Field(min_length=1, max_length=100)
    razorpay_signature: str = Field(min_length=1, max_length=200)


class ChangePreviewOut(BaseModel):
    plan: PaidPlanKey
    plan_name: str
    current_plan: PlanKey
    blocker: Optional[str] = None
    kind: Literal['upgrade', 'scheduled']
    charge_now_paise: int
    refund_paise: int
    starts_at: Optional[str] = None
    monthly_paise: int


class BillParty(BaseModel):
    legal_name: Optional[str] = None
    name: Optional[str] = None
    trade_name: Optional[str] = None
    gstin: Optional[str] = None
    address: str = ''
    state_code: str = ''
    state_name: str = ''
    email: str = ''
    sac: Optional[str] = None


class BillSummary(BaseModel):
    id: str
    kind: Literal['invoice', 'credit_note']
    tax_invoice: bool
    title: str
    number: str
    issue_date: str
    plan_name: Optional[str] = None
    total_paise: int
    original_number: Optional[str] = None


class BillOut(BillSummary):
    fy: str
    issued_at: str
    payment_id: Optional[str] = None
    refund_id: Optional[str] = None
    plan: Optional[PlanKey] = None
    period_start: Optional[str] = None
    period_end: Optional[str] = None
    description: str
    sac: Optional[str] = None
    seller: BillParty
    buyer: BillParty
    taxable_paise: int
    cgst_paise: int
    sgst_paise: int
    igst_paise: int
    rate_pct: int
    intra_state: bool
    amount_words: str
