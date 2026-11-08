from typing import Literal
from pydantic import BaseModel, EmailStr, Field
from models.auth import Role, StrictInput, OrgUpdate


class OrgCreate(OrgUpdate):
    pass


class OrgChoice(BaseModel):
    id: str
    organization_id: str
    name: str
    role: Role
    active: bool


class SwitchIn(StrictInput):
    membership_id: str = Field(min_length=1, max_length=100)


class MemberOut(BaseModel):
    id: str
    user_id: str
    name: str
    email: str
    role: Role


class RoleIn(StrictInput):
    role: Literal['admin', 'staff', 'accountant']


class InviteIn(RoleIn):
    email: EmailStr


class InviteOut(BaseModel):
    id: str
    email: str
    role: Literal['admin', 'staff', 'accountant']
    expires_at: str
    delivery: Literal['pending', 'accepted', 'failed'] = 'pending'


class InviteCreated(InviteOut):
    invitation_url: str