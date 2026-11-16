import re
from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from models.auth import StrictInput


InvoiceStatus = Literal['draft', 'sent', 'partial', 'paid', 'overdue']
ManualPaymentMethod = Literal['upi', 'bank_transfer', 'card', 'cash']
PaymentMethod = Literal['upi', 'bank_transfer', 'card', 'cash', 'online']  # 'online' only via Razorpay
PaymentSource = Literal['manual', 'claim', 'online']
ExpenseMethod = Literal['UPI', 'Bank transfer', 'Card', 'Cash', 'Auto-deducted']  # 'Auto-deducted': gateway fees
SAC_RE = re.compile(r'^[0-9]{6}$')
GST_RATES = {0, 5, 12, 18, 28}


class InvoiceLineIn(StrictInput):
    description: str = Field(min_length=1, max_length=240)
    sac: str = Field(default='998361', max_length=6)
    qty: int = Field(ge=1, le=10_000)
    rate_paise: int = Field(ge=1, le=100_000_000)
    gst_rate: int = Field(default=18)

    @field_validator('sac')
    @classmethod
    def valid_sac(cls, value: str) -> str:
        if not SAC_RE.match(value):
            raise ValueError('Enter a 6-digit SAC code')
        return value

    @field_validator('gst_rate')
    @classmethod
    def valid_gst_rate(cls, value: int) -> int:
        if value not in GST_RATES:
            raise ValueError('Choose a supported GST rate')
        return value


class InvoiceCreateIn(StrictInput):
    customer_id: str = Field(min_length=1, max_length=100)
    issue_date: date
    due_date: date
    lines: list[InvoiceLineIn] = Field(min_length=1, max_length=50)
    reminder_dates: list[date] = Field(default_factory=list, max_length=5)

    @model_validator(mode='after')
    def due_date_not_before_issue_date(self):
        if self.due_date < self.issue_date:
            raise ValueError('Due date cannot be before issue date')
        return self


class InvoiceLineOut(InvoiceLineIn):
    taxable_paise: int
    tax_paise: int


class PaymentOut(BaseModel):
    id: str
    amount_paise: int
    method: PaymentMethod
    received_on: str
    note: str
    source: PaymentSource = 'manual'


ReminderChannel = Literal['whatsapp', 'email', 'phone', 'sms', 'other']
ReminderTone = Literal['friendly', 'firm']


class ReminderLogOut(BaseModel):
    id: str
    sent_on: str
    channel: ReminderChannel
    note: str
    by_user_id: str
    at: str

class InvoiceOut(BaseModel):
    id: str
    customer_id: str
    customer_name: str
    customer_gstin: Optional[str] = None
    customer_state_code: str
    number: str
    seller_gstin: Optional[str] = None
    fy: str
    issue_date: str
    due_date: str
    status: InvoiceStatus
    intra_state: bool
    gst_enabled: bool
    lines: list[InvoiceLineOut]
    subtotal_paise: int
    cgst_paise: int
    sgst_paise: int
    igst_paise: int
    round_off_paise: int
    total_paise: int
    paid_paise: int
    payments: list[PaymentOut]
    reminders: list[ReminderLogOut] = Field(default_factory=list)
    reminder_dates: list[str] = Field(default_factory=list)
    pay_url: Optional[str] = None
    currency: Literal['INR'] = 'INR'
    created_at: str
    updated_at: str


class InvoiceStatusIn(StrictInput):
    status: Literal['sent']


class PaymentIn(StrictInput):
    amount_paise: int = Field(ge=1, le=100_000_000)
    method: ManualPaymentMethod
    received_on: date
    note: str = Field(default='', max_length=240)


class ExpenseIn(StrictInput):
    date: date
    category: str = Field(min_length=2, max_length=80)
    vendor: str = Field(min_length=2, max_length=120)
    amount_paise: int = Field(ge=1, le=100_000_000)
    gst_paise: int = Field(default=0, ge=0, le=100_000_000)
    method: ExpenseMethod
    note: str = Field(default='', max_length=240)

    @model_validator(mode='after')
    def gst_does_not_exceed_expense(self):
        if self.gst_paise > self.amount_paise:
            raise ValueError('GST credit cannot exceed the expense amount')
        return self


class ExpenseOut(ExpenseIn):
    id: str
    created_at: str
    updated_at: str
    source: Literal['manual', 'online'] = 'manual'  # 'online': gateway fee recorded automatically


class FinanceSummary(BaseModel):
    billed_paise: int
    collected_paise: int
    outstanding_paise: int
    overdue_paise: int
    expenses_paise: int
    net_cash_paise: int
    output_gst_paise: int
    input_gst_paise: int
    currency: Literal['INR'] = 'INR'
    as_of: str


class ReminderItem(BaseModel):
    invoice_id: str
    number: str
    customer_id: str
    customer_name: str
    contact_person: str = ''
    phone: str = ''
    email: str = ''
    issue_date: str
    due_date: str
    status: InvoiceStatus
    bucket: Literal['overdue', 'due_soon']
    days_overdue: int
    total_paise: int
    balance_paise: int
    reminder_count: int
    last_reminder_on: Optional[str] = None
    last_reminder_channel: Optional[ReminderChannel] = None
    # The newest reminder email MAXIMUMOS has not delivered (yet): waiting in the queue, failed or skipped, with why.
    email_status: Optional[Literal['queued', 'failed', 'skipped']] = None
    email_note: Optional[str] = None


class ReminderQueue(BaseModel):
    as_of: str
    due_soon_window_days: int
    overdue_count: int
    overdue_paise: int
    due_soon_count: int
    due_soon_paise: int
    items: list[ReminderItem]


class ReminderLogIn(StrictInput):
    channel: ReminderChannel
    note: str = Field(default='', max_length=240)


class ReminderEmailIn(StrictInput):
    text: str = Field(min_length=20, max_length=2000)


class ReminderEmailOut(BaseModel):
    to: str
    status: Literal['queued']
    message: str


class ReminderDraftIn(StrictInput):
    tone: ReminderTone = 'friendly'


class ReminderDraftOut(BaseModel):
    text: str
    source: Literal['ai', 'template']
    notice: Optional[str] = None
    model: Optional[str] = None
    pay_url: Optional[str] = None