from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from lib.payment_rules import PAN_RE, PIN_RE, clean_account_number, clean_ifsc, clean_vpa
from models.auth import StrictInput, clean_gstin

ClaimMethod = Literal['upi', 'bank_transfer', 'cash']
RouteBusinessType = Literal['individual', 'proprietorship', 'partnership', 'private_limited', 'public_limited', 'llp']
OnlineStatus = Literal['not_started', 'requested', 'needs_clarification', 'under_review', 'activated', 'suspended', 'failed']


# ---------- public payment page ----------

class PayLine(BaseModel):
    description: str
    qty: int
    amount_paise: int


class PayInvoice(BaseModel):
    number: str
    customer_name: str
    issue_date: str
    due_date: str
    status: str
    total_paise: int
    paid_paise: int
    balance_paise: int
    lines: list[PayLine]
    last_paid_on: Optional[str] = None


class PayBusiness(BaseModel):
    name: str
    city: str = ''
    gstin: Optional[str] = None


class PayUpi(BaseModel):
    vpa: str
    payee_name: str
    link: str


class PayBank(BaseModel):
    account_name: str
    account_number: str
    ifsc: str
    bank_name: str


class PayPageOut(BaseModel):
    business: PayBusiness
    invoice: PayInvoice
    upi: Optional[PayUpi] = None
    bank: Optional[PayBank] = None
    online: bool
    online_mode: Optional[Literal['razorpay', 'simulated']] = None
    claim_pending: bool
    claim_amount_paise: Optional[int] = None
    how_to_pay_missing: bool


class ClaimIn(StrictInput):
    method: ClaimMethod
    amount_paise: int = Field(ge=100, le=100_000_000)
    paid_on: date
    reference: str = Field(default='', max_length=40)
    note: str = Field(default='', max_length=240)
    website: str = Field(default='', max_length=0)  # honeypot: real people never fill it


class ClaimOut(BaseModel):
    message: str


class OrderOut(BaseModel):
    mode: Literal['razorpay', 'simulated']
    key_id: str
    order_id: str
    amount_paise: int
    business_name: str
    description: str
    script_url: str


class OrderVerifyIn(StrictInput):
    razorpay_order_id: str = Field(min_length=6, max_length=64)
    razorpay_payment_id: str = Field(min_length=6, max_length=64)
    razorpay_signature: str = Field(min_length=6, max_length=128)


class OrderVerifyOut(BaseModel):
    status: Literal['paid', 'processing']
    message: str


# ---------- claims (finance) ----------

class PaymentClaimOut(BaseModel):
    id: str
    invoice_id: str
    number: str
    customer_name: str
    amount_paise: int
    method: ClaimMethod
    reference: str
    paid_on: str
    note: str
    status: Literal['pending', 'confirmed', 'rejected']
    created_at: str
    decided_at: Optional[str] = None
    reason: Optional[str] = None
    invoice_balance_paise: Optional[int] = None


class ClaimConfirmIn(StrictInput):
    amount_paise: Optional[int] = Field(default=None, ge=1, le=100_000_000)
    received_on: Optional[date] = None


class ClaimRejectIn(StrictInput):
    reason: str = Field(default='', max_length=200)


class ReminderDatesIn(StrictInput):
    dates: list[date] = Field(default_factory=list, max_length=5)


# ---------- settings ----------

class PaymentSettingsIn(StrictInput):
    upi_id: str = Field(default='', max_length=100)
    payee_name: str = Field(default='', max_length=80)
    show_bank: bool = False
    bank_account_name: str = Field(default='', max_length=120)
    bank_account_number: str = Field(default='', max_length=24)
    bank_ifsc: str = Field(default='', max_length=11)
    bank_name: str = Field(default='', max_length=80)

    @field_validator('upi_id')
    @classmethod
    def _vpa(cls, v: str) -> str:
        return clean_vpa(v) if v else ''

    @field_validator('bank_account_number')
    @classmethod
    def _account(cls, v: str) -> str:
        return clean_account_number(v) if v else ''

    @field_validator('bank_ifsc')
    @classmethod
    def _ifsc(cls, v: str) -> str:
        return clean_ifsc(v) if v else ''

    @model_validator(mode='after')
    def bank_complete_when_shown(self):
        if self.show_bank and not (self.bank_account_name and self.bank_account_number and self.bank_ifsc):
            raise ValueError('To show bank details, add the account name, number and IFSC')
        return self


class OnlineOut(BaseModel):
    available: bool
    mode: Optional[Literal['razorpay', 'simulated']] = None
    entitled: bool
    required_plan: str
    status: OnlineStatus
    account_masked: str = ''
    legal_business_name: Optional[str] = None
    requested_at: Optional[str] = None
    activated_at: Optional[str] = None
    error: Optional[str] = None


class PaymentSettingsOut(BaseModel):
    upi_id: str = ''
    payee_name: str = ''
    show_bank: bool = False
    bank_account_name: str = ''
    bank_account_number: str = ''
    bank_ifsc: str = ''
    bank_name: str = ''
    can_edit: bool
    can_manage_online: bool
    online: OnlineOut


class OnlineSignupIn(StrictInput):
    legal_business_name: str = Field(min_length=4, max_length=200)
    business_type: RouteBusinessType
    pan: str = Field(min_length=10, max_length=10)
    gstin: Optional[str] = None
    contact_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str = Field(min_length=10, max_length=20)
    street: str = Field(min_length=3, max_length=100)
    city: str = Field(min_length=2, max_length=60)
    state_code: str = Field(min_length=2, max_length=2)
    postal_code: str = Field(min_length=6, max_length=6)
    account_number: str = Field(min_length=9, max_length=24)
    ifsc: str = Field(min_length=11, max_length=11)
    beneficiary_name: str = Field(min_length=2, max_length=120)
    accept_terms: Literal[True]

    _gst = field_validator('gstin')(clean_gstin)

    @field_validator('pan')
    @classmethod
    def _pan(cls, v: str) -> str:
        v = v.strip().upper()
        if not PAN_RE.match(v):
            raise ValueError('Enter a valid PAN like ABCDE1234F')
        return v

    @field_validator('postal_code')
    @classmethod
    def _pin(cls, v: str) -> str:
        if not PIN_RE.match(v):
            raise ValueError('Enter a 6-digit PIN code')
        return v

    @field_validator('phone')
    @classmethod
    def _phone(cls, v: str) -> str:
        digits = v.replace(' ', '').replace('-', '')
        digits = digits[3:] if digits.startswith('+91') else digits
        if not (len(digits) == 10 and digits.isdigit() and digits[0] in '6789'):
            raise ValueError('Enter a 10-digit Indian mobile number')
        return digits

    _account = field_validator('account_number')(clean_account_number)
    _ifsc = field_validator('ifsc')(clean_ifsc)
