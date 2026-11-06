import re
from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator

GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
STATE_CODE_RE = re.compile(r"^[0-9]{2}$")


def check_password(v: str) -> str:
    if len(v) < 8 or not re.search(r"[a-z]", v) or not re.search(r"[A-Z]", v) or not re.search(r"[0-9]", v):
        raise ValueError("Use 8+ characters with upper & lower case and a number")
    return v


def clean_gstin(v: Optional[str]) -> Optional[str]:
    if v is None or not v.strip():
        return None
    v = v.strip().upper()
    if not GSTIN_RE.match(v):
        raise ValueError("GSTIN format looks wrong")
    return v


class RegisterIn(BaseModel):
    business_name: str = Field(min_length=2, max_length=120)
    owner_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    business_type: str = Field(min_length=1, max_length=60)
    gstin: Optional[str] = None
    password: str = Field(max_length=128)
    plan: Literal["free", "starter", "professional", "business"] = "free"

    _pw = field_validator("password")(check_password)
    _gst = field_validator("gstin")(clean_gstin)


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class ForgotIn(BaseModel):
    email: EmailStr


class ResetIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(max_length=128)

    _pw = field_validator("password")(check_password)


class UserOut(BaseModel):
    id: str
    name: str
    email: str
    role: Literal["owner"]
    org_id: str
    email_verified: bool = False


class Organization(BaseModel):
    id: str
    name: str
    legal_name: str = ""
    gstin: Optional[str] = None
    pan: str = ""
    state_code: str = ""
    city: str = ""
    address: str = ""
    business_type: str = ""
    plan: str = "free"
    fy_label: str
    created_at: str


class MeOut(BaseModel):
    user: UserOut
    organization: Organization
    today: str  # server-anchored YYYY-MM-DD in Asia/Kolkata


class SessionOut(BaseModel):
    """200 for both states so signed-out visitors don't trigger browser console errors."""
    me: Optional[MeOut] = None


class OrgUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    legal_name: str = Field(default="", max_length=160)
    gstin: Optional[str] = None
    pan: str = Field(default="", max_length=10)
    state_code: str = Field(default="", max_length=2)
    city: str = Field(default="", max_length=80)
    address: str = Field(default="", max_length=300)
    business_type: str = Field(default="", max_length=60)

    _gst = field_validator("gstin")(clean_gstin)

    @field_validator("pan")
    @classmethod
    def _pan(cls, v: str) -> str:
        v = v.strip().upper()
        if v and not PAN_RE.match(v):
            raise ValueError("PAN format looks wrong")
        return v

    @field_validator("state_code")
    @classmethod
    def _state(cls, v: str) -> str:
        if v and not STATE_CODE_RE.match(v):
            raise ValueError("Choose a valid state")
        return v


class TokenIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)


class AuditEvent(BaseModel):
    id: str
    action: str
    detail: str
    at: str


class MessageOut(BaseModel):
    message: str
