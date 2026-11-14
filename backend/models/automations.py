from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field

from models.auth import StrictInput

AutomationKey = Literal['payment_reminders', 'weekly_summary', 'payment_receipts']
PreferenceKey = Literal['overdue', 'payments', 'leads', 'follow_ups', 'weekly_summary']


class LastRun(BaseModel):
    at: str
    status: str
    summary: str


class AutomationOut(BaseModel):
    key: str
    name: str
    description: str
    schedule: str
    channel: str
    available: bool
    unavailable_reason: Optional[str] = None
    required_plan: str
    entitled: bool
    enabled: bool
    state: Literal['on', 'off', 'paused', 'unavailable']
    contact_email: Optional[str] = None
    email_on: bool = True
    whatsapp_on: bool = False
    next_run_at: Optional[str] = None
    last_run: Optional[LastRun] = None
    sent_30d: int = 0
    failed_30d: int = 0


class AutomationList(BaseModel):
    plan: str
    plan_name: str
    can_manage: bool
    can_start_trial: bool
    items: list[AutomationOut]


class AutomationUpdate(StrictInput):
    enabled: bool
    contact_email: Optional[EmailStr] = None
    # Payment reminders only: which channels to use. None = leave as is.
    email: Optional[bool] = None
    whatsapp: Optional[bool] = None


class UpcomingReminder(BaseModel):
    invoice_id: str
    number: str
    customer_name: str
    email: str
    stage_label: str
    days_overdue: int
    balance_paise: int
    will_send: bool
    reason: Optional[str] = None
    owner_date: bool = False
    email_send: bool = False
    email_reason: Optional[str] = None
    whatsapp_used: bool = False
    whatsapp_label: str = ''
    whatsapp_send: bool = False
    whatsapp_reason: Optional[str] = None


class UpcomingReminders(BaseModel):
    run_at: str
    run_date: str
    sending: int
    held: int
    items: list[UpcomingReminder]


class EmailPreview(BaseModel):
    subject: str
    html: str
    to_label: str
    sample: bool


class DeliveryOut(BaseModel):
    id: str
    channel: Literal['email', 'whatsapp'] = 'email'
    kind: str
    automation: Optional[str] = None
    to: str
    subject: str
    status: Literal['queued', 'sending', 'sent', 'failed', 'skipped']
    attempts: int
    detail: Optional[str] = None
    created_at: str
    sent_at: Optional[str] = None
    next_attempt_at: Optional[str] = None
    wa_status: Optional[Literal['sent', 'delivered', 'read', 'failed']] = None


class RunOut(BaseModel):
    job: str
    period: str
    status: str
    at: str
    summary: str


class AutomationActivity(BaseModel):
    deliveries: list[DeliveryOut]
    runs: list[RunOut]


class NotificationOut(BaseModel):
    id: str
    category: str
    title: str
    detail: str
    link: str
    read: bool
    created_at: str


class NotificationInbox(BaseModel):
    unread: int
    items: list[NotificationOut]


class PreferenceOut(BaseModel):
    key: str
    label: str
    channel: Literal['in_app', 'email']
    enabled: bool


class PreferencesOut(BaseModel):
    items: list[PreferenceOut]
    weekly_summary_active: bool


class PreferencesIn(StrictInput):
    values: dict[PreferenceKey, bool] = Field(min_length=1, max_length=5)


class UnsubscribeInfo(BaseModel):
    business: str
    email_masked: str
    category_label: str
    unsubscribed: bool


class UnsubscribeIn(StrictInput):
    token: str = Field(min_length=16, max_length=64)
    unsubscribe: bool = True
