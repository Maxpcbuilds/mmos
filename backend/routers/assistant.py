"""AI Assistant: per-user conversation thread, guarded and metered through lib/ai_gateway.

Tenant context comes only from the server session. Each user sees only their own thread in the
active business; the model sees only role-permitted, minimised facts for that business.
"""

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from lib import ai_gateway, entitlements, languages
from lib.ai_context import AGENTS, agent_allowed, build_context, system_prompt
from lib.ai_provider import AIError, AINotConfigured, AIRejected, AIUnavailable, route_tier
from lib.db import db
from lib.receivables import format_date
from lib.security import get_current_user
from models.assistant import AgentKey, ChatIn, ChatMessageOut, ChatReplyOut, ContextOut, UsageOut

router = APIRouter(prefix='/assistant', tags=['assistant'])
MESSAGE_PROJECTION = {'_id': 0, 'org_id': 0, 'user_id': 0}
HISTORY_TURNS = 8
HISTORY_CHARS = 1500
BLOCKED_REPLY = languages.BLOCKED_REPLY['en']


def ai_http_error(exc: AIError) -> HTTPException:
    if isinstance(exc, AINotConfigured):
        return HTTPException(503, "The AI assistant isn't set up on this server yet. Add a Gemini API key to enable it.")
    if isinstance(exc, ai_gateway.AIPaused):
        return HTTPException(503, 'The AI assistant is paused for maintenance by MAXIMUMOS. Everything else keeps working — please try again later.')
    if isinstance(exc, ai_gateway.AILimitReached):
        return HTTPException(429, (
            f'Your business has used all {exc.limit} AI requests for {ai_gateway.period_label(exc.period)} '
            f'on the {exc.plan.capitalize()} plan. The allowance resets on {format_date(ai_gateway.period_resets_on(exc.period))}.'
        ))
    if isinstance(exc, ai_gateway.AIRateLimited):
        return HTTPException(429, "You're sending requests quickly. Please wait a minute and try again.")
    if isinstance(exc, AIRejected):
        return HTTPException(502, "The AI service couldn't process this request. Please try again later.")
    if isinstance(exc, AIUnavailable):
        return HTTPException(503, 'The AI assistant is busy right now. Please try again in a minute — the rest of MAXIMUMOS keeps working.')
    return HTTPException(503, 'The AI assistant is unavailable right now. Please try again later.')


def _public(message: dict) -> dict:
    return {key: value for key, value in message.items() if key not in ('org_id', 'user_id')}


AGENT_FEATURES = {'finance': 'ai_specialists', 'customer': 'ai_specialists', 'sales': 'ai_sales'}


async def _require_agent(agent: str, user: dict) -> None:
    if not agent_allowed(agent, user['role']):
        raise HTTPException(403, f'Your role does not include the {AGENTS[agent]["name"]}.')
    if agent in AGENT_FEATURES:
        await entitlements.ensure_feature(user['org_id'], AGENT_FEATURES[agent])


@router.get('/usage', response_model=UsageOut)
async def usage(user: dict = Depends(get_current_user)):
    return await ai_gateway.usage_snapshot(user['org_id'])


@router.get('/context', response_model=ContextOut)
async def context(agent: AgentKey = Query('business'), user: dict = Depends(get_current_user)):
    """Exactly what the chosen agent would see for this user — shown in the UI for transparency."""
    await _require_agent(agent, user)
    return await build_context(user, agent, await ai_gateway.plan_for(user['org_id']))


@router.get('/messages', response_model=list[ChatMessageOut])
async def list_messages(user: dict = Depends(get_current_user)):
    rows = await db.ai_messages.find({'org_id': user['org_id'], 'user_id': user['id']}, MESSAGE_PROJECTION).sort('at', -1).to_list(50)
    return list(reversed(rows))


@router.post('/messages', response_model=ChatReplyOut, status_code=201)
async def send_message(body: ChatIn, user: dict = Depends(get_current_user)):
    await _require_agent(body.agent, user)
    plan = await ai_gateway.plan_for(user['org_id'])
    business = await build_context(user, body.agent, plan)
    language = languages.language_of(user)  # replies come back in the language the user picked
    history = await db.ai_messages.find({'org_id': user['org_id'], 'user_id': user['id']}, {'_id': 0, 'author': 1, 'text': 1}).sort('at', -1).to_list(HISTORY_TURNS)
    contents = [{'role': 'user' if row['author'] == 'user' else 'model', 'parts': [{'text': row['text'][:HISTORY_CHARS]}]} for row in reversed(history)]
    while contents and contents[0]['role'] != 'user':
        contents.pop(0)
    contents.append({'role': 'user', 'parts': [{'text': body.text}]})

    try:
        result = await ai_gateway.run(
            user, feature='chat', agent=body.agent, tier=route_tier('chat', body.agent, body.text),
            system=system_prompt(body.agent, business, language), contents=contents, max_output_tokens=900,
        )
    except AIError as exc:
        raise ai_http_error(exc) from exc

    reply = result.text if result.text and not result.blocked else languages.BLOCKED_REPLY[language]
    if result.finish_reason == 'MAX_TOKENS' and result.text:
        reply += '\n\n' + languages.SHORTENED_NOTE[language]
    now = datetime.now(timezone.utc)
    question = {'id': str(uuid.uuid4()), 'org_id': user['org_id'], 'user_id': user['id'], 'agent': body.agent, 'author': 'user', 'text': body.text, 'at': now.isoformat(), 'model': None}
    answer = {'id': str(uuid.uuid4()), 'org_id': user['org_id'], 'user_id': user['id'], 'agent': body.agent, 'author': 'assistant', 'text': reply, 'at': (now + timedelta(milliseconds=1)).isoformat(), 'model': result.model}
    await db.ai_messages.insert_many([dict(question), dict(answer)])
    return {'messages': [_public(question), _public(answer)], 'usage': await ai_gateway.usage_snapshot(user['org_id'])}


@router.delete('/messages', status_code=204)
async def clear_messages(user: dict = Depends(get_current_user)):
    await db.ai_messages.delete_many({'org_id': user['org_id'], 'user_id': user['id']})
    return Response(status_code=204)
