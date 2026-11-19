import json
import re
from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from lib.common_passwords import is_common

Role = Literal['owner', 'admin', 'staff', 'accountant']
Language = Literal['en', 'ta', 'ml', 'hi']  # lib/languages.py

class StrictInput(BaseModel):
    model_config = ConfigDict(extra='forbid')

    @field_validator('*', mode='before')
    @classmethod
    def trim_text(cls, v, info):
        return v.strip() if isinstance(v, str) and info.field_name not in ('password', 'token') else v

GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
STATE_CODE_RE = re.compile(r"^[0-9]{2}$")


def check_password(v: str) -> str:
    if len(v) < 8 or not re.search(r"[a-z]", v) or not re.search(r"[A-Z]", v) or not re.search(r"[0-9]", v):
        raise ValueError("Use 8+ characters with upper & lower case and a number")
    if is_common(v):
        raise ValueError("This password is one of the first ones attackers try. Pick something less common, such as three unrelated words and a number")
    return v


def clean_gstin(v: Optional[str]) -> Optional[str]:
    if v is None or not v.strip():
        return None
    v = v.strip().upper()
    if not GSTIN_RE.match(v):
        raise ValueError("GSTIN format looks wrong")
    return v


class RegisterIn(StrictInput):
    business_name: str = Field(min_length=2, max_length=120)
    owner_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    business_type: str = Field(min_length=1, max_length=60)
    gstin: Optional[str] = None
    password: str = Field(max_length=128)
    plan: Literal["free", "starter", "professional", "business"] = "free"
    accept_terms: bool = Field(default=False, validate_default=True)  # the sign-up checkbox: Terms of Service + Privacy Policy (recorded with its version)
    language: Optional[Language] = None  # the language picked on the sign-up page, saved on the new user
    captcha: Optional[str] = Field(default=None, max_length=2048)  # Cloudflare Turnstile token when the bot check is on (lib/turnstile.py)

    _pw = field_validator("password")(check_password)
    _gst = field_validator("gstin")(clean_gstin)

    @field_validator("accept_terms")
    @classmethod
    def _must_accept(cls, value: bool) -> bool:
        if value is not True:
            raise ValueError("Please accept the Terms of Service and Privacy Policy to create an account")
        return value


class LoginIn(StrictInput):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class ForgotIn(StrictInput):
    email: EmailStr


class ResetIn(StrictInput):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(max_length=128)

    _pw = field_validator("password")(check_password)


class UserOut(BaseModel):
    id: str
    name: str
    email: str
    role: Role
    org_id: str
    email_verified: bool = False
    language: Optional[Language] = None  # None until they pick one; the app then uses the device's choice (English by default)


class LanguageIn(StrictInput):
    language: Language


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
    currency: Literal['INR'] = 'INR'
    timezone: str = 'Asia/Kolkata'
    fy_label: str
    created_at: str
    suspended: bool = False
    suspended_message: str = ""


class MeOut(BaseModel):
    user: UserOut
    organization: Organization
    today: str  # server-anchored YYYY-MM-DD in Asia/Kolkata


class SessionOut(BaseModel):
    """200 for both states so signed-out visitors don't trigger browser console errors."""
    me: Optional[MeOut] = None


class OrgUpdate(StrictInput):
    name: str = Field(min_length=2, max_length=120)
    legal_name: str = Field(default="", max_length=160)
    gstin: Optional[str] = None
    pan: str = Field(default="", max_length=10)
    state_code: str = Field(default="", max_length=2)
    city: str = Field(default="", max_length=80)
    address: str = Field(default="", max_length=300)
    business_type: str = Field(default="", max_length=60)

    _gst = field_validator("gstin")(clean_gstin)

    @model_validator(mode='after')
    def gst_matches_profile(self):
        if self.gstin and self.state_code and self.gstin[:2] != self.state_code:
            raise ValueError('GSTIN state code must match your state')
        if self.gstin and self.pan and self.gstin[2:12] != self.pan:
            raise ValueError('PAN must match your GSTIN')
        return self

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


class MfaChallengeOut(BaseModel):
    """Login answer when the password is right and two-step sign-in is on: send the code to /auth/login/mfa."""
    mfa_required: Literal[True] = True


class MfaCodeIn(StrictInput):
    """A 6-digit authenticator code, or one of the single-use recovery codes."""
    code: Optional[str] = Field(default=None, max_length=12)
    recovery_code: Optional[str] = Field(default=None, max_length=24)

    @model_validator(mode='after')
    def one_code(self):
        if bool(self.code) == bool(self.recovery_code):
            raise ValueError('Enter the 6-digit code from your authenticator app, or a recovery code')
        return self


class MfaPasswordIn(StrictInput):
    password: str = Field(min_length=1, max_length=128)


class MfaConfirmIn(StrictInput):
    code: str = Field(min_length=6, max_length=12)


class MfaProtectedIn(MfaCodeIn):
    """Turning two-step sign-in off, or making new recovery codes: the password and a current code."""
    password: str = Field(min_length=1, max_length=128)


class MfaStatusOut(BaseModel):
    enabled: bool
    enabled_at: Optional[str] = None
    recovery_codes_left: int = 0


class MfaSetupOut(BaseModel):
    secret: str  # also shown as text for people who can't scan the QR code
    otpauth_uri: str


class MfaCodesOut(BaseModel):
    recovery_codes: list[str]  # shown once; only their hashes are stored
    status: MfaStatusOut


class TokenIn(StrictInput):
    token: str = Field(min_length=20, max_length=200)


class AuditEvent(BaseModel):
    id: str
    action: str
    detail: str
    at: str


class MessageOut(BaseModel):
    message: str


class CsrfOut(BaseModel):
    token: str


class DeviceSessionOut(BaseModel):
    """One place this person is signed in (Settings → Security → Signed-in devices)."""
    id: str  # empty for sessions from before device names were kept; those go with "Sign out all other devices"
    device: str
    ip: str
    signed_in_at: datetime
    current: bool


class SignOutDeviceIn(StrictInput):
    id: Optional[str] = Field(default=None, max_length=40)
    others: bool = False


class SignedOutOut(BaseModel):
    signed_out: int


class PasskeyOut(BaseModel):
    """A passkey in Settings → Security (lib/passkeys.py)."""
    id: str
    name: str  # the provider (Google Password Manager, Windows Hello…) or the browser it was added from
    device: str
    synced: bool  # kept in the person's Google, Apple or password-manager account, so their other devices have it too
    created_at: datetime
    last_used_at: Optional[datetime] = None


class PasskeyOptionsOut(BaseModel):
    options: dict[str, Any]  # for navigator.credentials.create() / .get(), in the WebAuthn JSON form


class PasskeyCredentialIn(StrictInput):
    """The browser's answer from navigator.credentials, as JSON. lib/passkeys.py checks every part of it."""
    credential: dict[str, Any]

    @field_validator('credential')
    @classmethod
    def not_too_large(cls, v: dict) -> dict:
        if len(json.dumps(v)) > 16_000:
            raise ValueError('This passkey answer is too large')
        return v


class PasskeyRemoveIn(StrictInput):
    id: str = Field(min_length=8, max_length=40)
    password: str = Field(min_length=1, max_length=128)


class RootOut(BaseModel):
    message: str
    version: str
