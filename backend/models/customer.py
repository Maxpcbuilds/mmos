import re
from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator

from models.auth import STATE_CODE_RE, StrictInput, clean_gstin

Segment = Literal["retainer", "project", "lead", "inactive"]
NoteType = Literal["call", "email", "meeting", "note"]
PHONE_RE = re.compile(r"^(\+91)?[6-9][0-9]{9}$")


class CustomerIn(StrictInput):
    name: str = Field(min_length=2, max_length=120)
    contact_person: str = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str = Field(max_length=20)
    city: str = Field(default="", max_length=80)
    state_code: str = Field(max_length=2)
    gstin: Optional[str] = None
    segment: Segment = "lead"
    source: str = Field(default="", max_length=60)
    next_follow_up: Optional[date] = None
    # The customer agreed to get WhatsApp messages from this business (WhatsApp requires it). None = leave as is.
    whatsapp_ok: Optional[bool] = None

    _gst = field_validator("gstin")(clean_gstin)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        v = re.sub(r"[\s-]", "", v)
        if not PHONE_RE.match(v):
            raise ValueError("Enter a 10-digit Indian mobile number")
        return v[-10:]

    @field_validator("state_code")
    @classmethod
    def _state(cls, v: str) -> str:
        if not STATE_CODE_RE.match(v):
            raise ValueError("Choose a state")
        return v


class CustomerNote(BaseModel):
    id: str
    date: str
    type: NoteType
    note: str


class NoteIn(StrictInput):
    type: NoteType = "note"
    note: str = Field(min_length=1, max_length=1000)


class CustomerOut(BaseModel):
    id: str
    name: str
    contact_person: str
    email: str
    phone: str
    city: str
    state_code: str
    gstin: Optional[str] = None
    segment: Segment
    source: str
    next_follow_up: Optional[str] = None
    whatsapp_ok: bool = False
    whatsapp_opted_out_at: Optional[str] = None
    notes: list[CustomerNote] = []
    created_at: str
    updated_at: str
