from datetime import date
from typing import Any, Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator

from models.auth import StrictInput

AdminRole = Literal['super_admin', 'support', 'billing']
Reason = Field(min_length=10, max_length=300, description='Why — shown in the audit log')


def _clean(value: str) -> str:
    return ' '.join((value or '').split())


class PlatformStatusOut(BaseModel):
    announcement: Optional[dict] = None
    signups_open: bool = True
    turnstile_site_key: Optional[str] = None  # set when the sign-up bot check is on (lib/turnstile.py)


class LegalOut(BaseModel):
    """Who runs MAXIMUMOS, for the public legal pages (lib/legal.py); optional fields are empty strings when not set."""
    brand: str
    legal_name: str
    address: str
    city: str
    contact_email: str
    support_hours: str
    phone: str
    grievance_officer: str
    grievance_email: str
    gstin: str
    ai_billing: Literal['free', 'paid']
    version: str
    effective_date: str
    missing: list[str]
    complete: bool


# ---------- auth ----------

class AdminLoginIn(StrictInput):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class AdminLoginOut(BaseModel):
    step: Literal['enroll', 'verify']
    secret: Optional[str] = None
    otpauth_uri: Optional[str] = None


class AdminMfaIn(StrictInput):
    code: Optional[str] = Field(default=None, max_length=12)
    recovery_code: Optional[str] = Field(default=None, max_length=20)


class AdminMeOut(BaseModel):
    user_id: str
    email: str
    name: str
    role: AdminRole
    role_label: str
    expires_at: str
    recovery_codes_left: int = 0


class AdminSessionOut(BaseModel):
    admin: Optional[AdminMeOut] = None


class AdminMfaOut(BaseModel):
    admin: AdminMeOut
    recovery_codes: Optional[list[str]] = None


# ---------- businesses ----------

class OrgRow(BaseModel):
    id: str
    name: str
    plan: str
    phase: str
    created_at: str
    members: int
    owner_name: str = ''
    owner_email: str = ''  # masked
    suspended: bool = False
    business_type: str = ''


class OrgListOut(BaseModel):
    items: list[OrgRow]
    total: int


class ReasonIn(StrictInput):
    reason: str = Reason

    @field_validator('reason')
    @classmethod
    def tidy(cls, value: str) -> str:
        return _clean(value)


class SuspendIn(ReasonIn):
    message: str = Field(default='', max_length=300, description='Shown to the business; leave empty for the standard text')


class ExtendTrialIn(ReasonIn):
    days: int = Field(ge=1, le=30)


class CompIn(ReasonIn):
    plan: Literal['starter', 'professional', 'business']
    until: date


class RefundIn(ReasonIn):
    amount_paise: int = Field(ge=100, le=10_000_000)


class OrgDetailOut(BaseModel):
    id: str
    name: str
    legal_name: str = ''
    gstin: Optional[str] = None
    state_code: str = ''
    city: str = ''
    business_type: str = ''
    created_at: str
    suspension: Optional[dict] = None
    subscription: dict
    usage: dict
    members: list[dict]
    counts: dict
    totals: dict
    recent_invoices: list[dict]
    bills: list[dict]
    billing_tasks: list[dict]
    email_problems: list[dict]
    activity: list[dict]
    access_expires_at: str


class AccessOut(BaseModel):
    org_id: str
    name: str = ''
    active: bool = True
    expires_at: Optional[str] = None


# ---------- users ----------

class UserRow(BaseModel):
    id: str
    name: str
    email: str  # masked unless it was the search term
    email_verified: bool
    disabled: bool
    created_at: str
    businesses: int
    is_admin: bool
    two_step: bool = False  # two-step sign-in is on


class UserListOut(BaseModel):
    items: list[UserRow]
    total: int


# ---------- dashboards ----------

class OverviewOut(BaseModel):
    as_of: str
    businesses: int
    users: int
    active_7d: int
    paying: int
    trials: int
    complimentary: int
    mrr_paise: int
    arr_paise: int
    churn_30d_pct: Optional[float] = None
    trial_conversion_pct: Optional[float] = None
    plan_mix: dict[str, int]
    signups: list[dict]
    revenue: list[dict]
    ai_cost_micros_inr: int
    ai_requests: int
    open_tickets: int
    health: dict


class RevenueOut(BaseModel):
    as_of: str
    mrr_paise: int
    arr_paise: int
    mrr_cancelling_paise: int
    paying_by_plan: dict[str, int]
    trials: int
    trial_conversion_pct: Optional[float] = None
    churn_30d_pct: Optional[float] = None
    revenue: list[dict]
    past_due: list[dict]
    cancelling: list[dict]
    trials_ending: list[dict]
    failed_tasks: list[dict]


class AiUsageOut(BaseModel):
    period: str
    paused: bool
    models: dict[str, str]
    totals: dict[str, int]
    by_model: list[dict]
    by_feature: list[dict]
    top_businesses: list[dict]


class HealthOut(BaseModel):
    as_of: str
    status: Literal['ok', 'warning', 'critical']
    checks: list[dict]
    traffic_24h: dict[str, Any]
    recent_errors: list[dict] = []  # unhandled server errors, newest first (type, path, request id — no data)


# ---------- settings ----------

class AnnouncementIn(StrictInput):
    active: bool
    text: str = Field(default='', max_length=240)
    tone: Literal['info', 'warning'] = 'info'


class ConfigIn(StrictInput):
    announcement: Optional[AnnouncementIn] = None
    signups_open: Optional[bool] = None
    ai_enabled: Optional[bool] = None
    ai_model_small: Optional[str] = Field(default=None, max_length=64)
    ai_model_large: Optional[str] = Field(default=None, max_length=64)
    reason: str = Reason


class ConfigOut(BaseModel):
    announcement: dict
    signups_open: bool
    ai_enabled: bool
    ai_models: dict[str, Optional[str]]
    default_models: dict[str, str]
    updated_by: Optional[str] = None
    updated_at: Optional[str] = None
    plans: list[dict]


class AdminRow(BaseModel):
    user_id: str
    name: str
    email: str
    role: AdminRole
    mfa_enabled: bool
    active: bool
    created_at: str
    last_sign_in_at: Optional[str] = None


class AdminCreateIn(ReasonIn):
    email: EmailStr
    role: AdminRole


class AdminRoleIn(ReasonIn):
    role: AdminRole


class AuditRow(BaseModel):
    id: str
    admin_email: Optional[str] = None
    action: str
    target_type: Optional[str] = None
    target_id: Optional[str] = None
    org_id: Optional[str] = None
    reason: Optional[str] = None
    detail: str = ''
    ip: Optional[str] = None
    at: str


# ---------- support tickets ----------

TicketCategory = Literal['question', 'billing', 'bug', 'feature', 'account', 'privacy']
TicketStatus = Literal['open', 'waiting', 'closed']


class TicketIn(StrictInput):
    subject: str = Field(min_length=5, max_length=120)
    category: TicketCategory = 'question'
    message: str = Field(min_length=10, max_length=4000)


class TicketReplyIn(StrictInput):
    message: str = Field(min_length=1, max_length=4000)


class AdminTicketReplyIn(TicketReplyIn):
    internal: bool = False
    status: Optional[TicketStatus] = None


class TicketStatusIn(StrictInput):
    status: TicketStatus


class TicketMessage(BaseModel):
    id: str
    author: Literal['customer', 'support']
    author_name: str
    text: str
    at: str
    internal: bool = False


class TicketOut(BaseModel):
    id: str
    number: str
    subject: str
    category: TicketCategory
    status: TicketStatus
    requester_name: str
    created_at: str
    updated_at: str
    messages: list[TicketMessage] = Field(default_factory=list)
    unread_by_customer: bool = False


class AdminTicketOut(TicketOut):
    org_id: str
    org_name: str = ''
    org_plan: str = ''
    requester_email: str = ''
    assigned_to: Optional[str] = None
    unread_by_support: bool = False


# ---------- launch checklist, backups (Phase 10) ----------

class LaunchItem(BaseModel):
    key: str
    group: str
    label: str
    status: Literal['done', 'todo', 'recommended', 'manual', 'info']
    detail: str
    fix: str = ''


class LaunchOut(BaseModel):
    as_of: str
    ready: bool
    todo: int
    recommended: int
    manual: int
    items: list[LaunchItem]


class BackupRun(BaseModel):
    id: str
    kind: Literal['backup', 'drill']
    status: Literal['running', 'done', 'failed']
    by: str = 'scheduler'
    started_at: str
    finished_at: Optional[str] = None
    key: Optional[str] = None
    size_bytes: Optional[int] = None
    documents: Optional[int] = None
    collections: Optional[int] = None
    seconds: Optional[float] = None
    attempts: Optional[int] = None
    error: Optional[str] = None


class BackupConfig(BaseModel):
    configured: bool
    target: Optional[Literal['s3', 'dir']] = None
    where: Optional[str] = None
    problems: list[str]


class BackupsOut(BaseModel):
    as_of: str
    config: BackupConfig
    last_success: Optional[BackupRun] = None
    last_backup: Optional[BackupRun] = None
    last_drill: Optional[BackupRun] = None
    runs: list[BackupRun]


class EraseIn(ReasonIn):
    """Irreversible: the admin types the business name (or the person's email) to confirm."""
    confirm: str = Field(min_length=1, max_length=200)
