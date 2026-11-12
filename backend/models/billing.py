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


class CatalogOut(BaseModel):
    plans: list[PlanOut]
    features: list[FeatureRow]
    gst_rate_pct: int
    trial_plan: PlanKey
    trial_days: int
    currency: Literal['INR'] = 'INR'


class GatewayInfo(BaseModel):
    configured: bool
    plans_available: list[PaidPlanKey]


class HistoryEntry(BaseModel):
    at: str
    event: str
    detail: str = ''


class SubscriptionOut(BaseModel):
    plan: PlanKey
    plan_name: str
    phase: Literal['free', 'trial', 'trial_converting', 'activating', 'active', 'past_due', 'cancelled']
    limits: PlanLimits
    trial_plan: Optional[PlanKey] = None
    trial_ends_at: Optional[str] = None
    trial_days_left: Optional[int] = None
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
