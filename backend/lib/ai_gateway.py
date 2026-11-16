"""AI gateway: plan limits checked before every call, per-user/org rate limits, usage metering.

Every AI request goes through `run()`. The monthly request is reserved atomically before the
provider is called and refunded if every model fails, so limits hold under concurrency and
customers are never charged for an outage. Each attempt is recorded in `ai_usage`.
"""

import uuid
from datetime import date, datetime, timezone
from typing import Optional

from fastapi import HTTPException
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from lib.ai_provider import AIConfig, AIError, AINotConfigured, AIResult, Tier, estimate_cost_micros_inr, generate
from lib.billing import resolve
from lib.plans import AI_REQUESTS, limits_for
from lib.dates import today_iso
from lib.db import db
from lib import platform_config
from lib.security import rate_limit

# Requests per calendar month (Asia/Kolkata), per business. Mirrors the blueprint §6 plan table.
PLAN_AI_REQUESTS = AI_REQUESTS  # from the plan catalog (lib/plans.py)
USER_REQUESTS_PER_MINUTE = 8
ORG_REQUESTS_PER_MINUTE = 20
MONTHS = ('January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December')


class AILimitReached(AIError):
    def __init__(self, used: int, limit: int, plan: str, period: str):
        super().__init__('monthly AI limit reached')
        self.used, self.limit, self.plan, self.period = used, limit, plan, period


class AIPaused(AIError):
    """A super admin paused the AI assistant platform-wide (admin console → Settings)."""


class AIRateLimited(AIError):
    pass


def current_period() -> str:
    return today_iso('Asia/Kolkata')[:7]


def period_label(period: str) -> str:
    year, month = period.split('-')
    return f'{MONTHS[int(month) - 1]} {year}'


def period_resets_on(period: str) -> str:
    year, month = (int(part) for part in period.split('-'))
    return date(year + (month == 12), month % 12 + 1, 1).isoformat()


async def allowance_for(org_id: str) -> tuple[str, int]:
    """The effective plan right now (trial, paid, grace or Free) from the subscription record, and its
    AI requests a month (lower during a free trial); organization.plan is display-only."""
    subscription = await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0})
    state = resolve(subscription, datetime.now(timezone.utc))
    plan = state['plan'] if state['plan'] in PLAN_AI_REQUESTS else 'free'
    return plan, limits_for(plan, state['phase'])['ai_requests_per_month']


async def plan_for(org_id: str) -> str:
    return (await allowance_for(org_id))[0]


async def usage_snapshot(org_id: str) -> dict:
    config = await platform_config.ai_config(AIConfig.from_env())
    paused = not (await platform_config.get())['ai_enabled']
    period = current_period()
    plan, limit = await allowance_for(org_id)
    counter = await db.ai_usage_counters.find_one({'org_id': org_id, 'period': period}, {'_id': 0}) or {}
    used = min(int(counter.get('requests', 0)), limit)
    return {
        'configured': config.configured,
        'paused': paused,
        'provider': 'gemini',
        'billing': config.billing,
        'plan': plan,
        'period': period,
        'period_label': period_label(period),
        'resets_on': period_resets_on(period),
        'requests_used': used,
        'requests_limit': limit,
        'requests_remaining': max(limit - used, 0),
        'input_tokens': int(counter.get('input_tokens', 0)),
        'output_tokens': int(counter.get('output_tokens', 0)),
        'estimated_cost_micros_inr': int(counter.get('cost_micros_inr', 0)),
        'models': {'small': config.small_model, 'large': config.large_model},
    }


async def _reserve(org_id: str, period: str, limit: int, plan: str) -> None:
    """Atomically take one request from this month's allowance or raise AILimitReached."""
    now = datetime.now(timezone.utc).isoformat()
    for _ in range(2):
        updated = await db.ai_usage_counters.find_one_and_update(
            {'org_id': org_id, 'period': period, 'requests': {'$lt': limit}},
            {'$inc': {'requests': 1}, '$set': {'updated_at': now}},
            return_document=ReturnDocument.AFTER,
        )
        if updated:
            return
        if await db.ai_usage_counters.find_one({'org_id': org_id, 'period': period}, {'_id': 1}):
            break
        if limit < 1:
            break
        try:
            await db.ai_usage_counters.insert_one({
                'org_id': org_id, 'period': period, 'requests': 1, 'input_tokens': 0,
                'output_tokens': 0, 'cost_micros_inr': 0, 'created_at': now, 'updated_at': now,
            })
            return
        except DuplicateKeyError:
            continue  # a concurrent first request created the counter; retry the conditional update
    raise AILimitReached(limit, limit, plan, period)


async def _refund(org_id: str, period: str) -> None:
    await db.ai_usage_counters.update_one({'org_id': org_id, 'period': period, 'requests': {'$gt': 0}}, {'$inc': {'requests': -1}})


async def _guard_rate(user: dict) -> None:
    try:
        await rate_limit(f'ai:user:{user["id"]}', USER_REQUESTS_PER_MINUTE, 60)
        await rate_limit(f'ai:org:{user["org_id"]}', ORG_REQUESTS_PER_MINUTE, 60)
    except HTTPException as exc:
        if exc.status_code == 429:
            raise AIRateLimited() from exc
        raise


async def _record(user: dict, *, feature: str, agent: str, period: str, status: str, result: Optional[AIResult], config: AIConfig) -> int:
    cost = estimate_cost_micros_inr(result.model, result.input_tokens, result.output_tokens, config.usd_inr) if result else 0
    await db.ai_usage.insert_one({
        'id': str(uuid.uuid4()), 'org_id': user['org_id'], 'user_id': user['id'], 'feature': feature, 'agent': agent,
        'provider': 'gemini', 'model': result.model if result else '', 'status': status, 'period': period,
        'input_tokens': result.input_tokens if result else 0, 'output_tokens': result.output_tokens if result else 0,
        'thought_tokens': result.thought_tokens if result else 0, 'cost_micros_inr': cost, 'billing': config.billing,
        'fallback_used': bool(result and result.fallback_used), 'attempts': result.attempts if result else 0,
        'latency_ms': result.latency_ms if result else 0, 'at': datetime.now(timezone.utc).isoformat(),
    })
    if result:
        await db.ai_usage_counters.update_one(
            {'org_id': user['org_id'], 'period': period},
            {'$inc': {'input_tokens': result.input_tokens, 'output_tokens': result.output_tokens, 'cost_micros_inr': cost}},
        )
    return cost


async def run(user: dict, *, feature: str, agent: str, tier: Tier, system: str, contents: list[dict], max_output_tokens: int) -> AIResult:
    """Guarded, metered AI call. Raises an AIError subclass the router maps to a friendly message."""
    config = await platform_config.ai_config(AIConfig.from_env())
    if not config.configured:
        raise AINotConfigured()
    if not (await platform_config.get())['ai_enabled']:
        raise AIPaused()
    await _guard_rate(user)
    period = current_period()
    plan, limit = await allowance_for(user['org_id'])
    await _reserve(user['org_id'], period, limit, plan)
    try:
        result = await generate(config, tier=tier, system=system, contents=contents, max_output_tokens=max_output_tokens)
    except Exception:
        await _refund(user['org_id'], period)
        await _record(user, feature=feature, agent=agent, period=period, status='failed', result=None, config=config)
        raise
    await _record(user, feature=feature, agent=agent, period=period, status='blocked' if result.blocked else 'ok', result=result, config=config)
    return result
