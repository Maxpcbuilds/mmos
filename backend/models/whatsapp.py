from typing import Literal, Optional

from pydantic import BaseModel, Field

from models.auth import StrictInput

META_ID = r'^[0-9A-Za-z_\-:.]{1,64}$'


class WhatsAppOut(BaseModel):
    available: bool  # WhatsApp is set up on this server
    mode: Optional[Literal['meta', 'simulated']] = None
    # What the browser needs to open Meta's Embedded Signup (public values, not secrets).
    app_id: Optional[str] = None
    config_id: Optional[str] = None
    graph_version: Optional[str] = None
    entitled: bool
    required_plan: str
    can_manage: bool
    connected: bool
    status: Optional[Literal['connected', 'needs_reconnect']] = None
    display_phone: Optional[str] = None
    verified_name: Optional[str] = None
    keeps_app: bool = False
    template_status: Optional[Literal['pending', 'approved', 'rejected', 'paused', 'disabled']] = None
    template_reason: Optional[str] = None
    connected_at: Optional[str] = None
    error: Optional[str] = None
    allowance: int = 0
    used_this_month: int = 0
    customers_agreed: int = 0
    customers_total: int = 0
    reminders_on: bool = False
    message_preview: str


class WhatsAppConnectIn(StrictInput):
    code: str = Field(min_length=4, max_length=2048)
    waba_id: str = Field(pattern=META_ID)
    phone_number_id: str = Field(pattern=META_ID)
    keeps_app: bool = False  # the owner keeps using the WhatsApp Business app on this number
