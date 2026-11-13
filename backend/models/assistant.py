from typing import Literal, Optional

from pydantic import BaseModel, Field

from models.auth import StrictInput

AgentKey = Literal['business', 'finance', 'customer', 'sales']


class ChatIn(StrictInput):
    agent: AgentKey = 'business'
    text: str = Field(min_length=1, max_length=2000)


class ChatMessageOut(BaseModel):
    id: str
    agent: AgentKey
    author: Literal['user', 'assistant']
    text: str
    at: str
    model: Optional[str] = None


class UsageModels(BaseModel):
    small: str
    large: str


class UsageOut(BaseModel):
    configured: bool
    paused: bool = False  # paused platform-wide by MAXIMUMOS (admin console)
    provider: Literal['gemini']
    billing: Literal['free', 'paid']
    plan: str
    period: str
    period_label: str
    resets_on: str
    requests_used: int
    requests_limit: int
    requests_remaining: int
    input_tokens: int
    output_tokens: int
    estimated_cost_micros_inr: int
    models: UsageModels


class ChatReplyOut(BaseModel):
    messages: list[ChatMessageOut]
    usage: UsageOut


class ContextSection(BaseModel):
    key: str
    title: str
    facts: list[str]


class ContextWithheld(BaseModel):
    key: str
    title: str


class ContextOut(BaseModel):
    agent: AgentKey
    sections: list[ContextSection]
    withheld: list[ContextWithheld]
    excluded: str
    as_of: str
