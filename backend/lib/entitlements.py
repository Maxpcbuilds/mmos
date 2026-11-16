"""What a business may use right now: its effective plan, feature checks and usage limits.

The plan comes from the subscription record through lib.billing.resolve (trial, paid, grace or Free),
so a trial ending or a lapsed payment changes access with no background job. Limits only stop NEW
items: after a downgrade nothing is deleted, hidden or locked; the business just can't add more
until it is back under the limit or upgrades. Refusals use HTTP 402 with a plain-language reason.
"""

from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException

from lib.billing import resolve
from lib.db import db
from lib.plans import FEATURES, LIMIT_KEYS, feature_block, has_feature, limit_block, limit_of, limits_for
from lib.receivables import today_ist

IST = timezone(timedelta(hours=5, minutes=30))
PLAN_REQUIRED = 402


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def current_plan(org_id: str, now: datetime | None = None, *, session=None) -> str:
    sub = await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0}, session=session)
    return resolve(sub, now or utcnow())['plan']


def month_bounds_utc(today: date) -> tuple[str, str]:
    """The current IST calendar month as UTC ISO bounds [start, end) for comparing created_at strings."""
    start = datetime(today.year, today.month, 1, tzinfo=IST)
    end = datetime(today.year + (today.month == 12), today.month % 12 + 1, 1, tzinfo=IST)
    return start.astimezone(timezone.utc).isoformat(), end.astimezone(timezone.utc).isoformat()


async def count(org_id: str, kind: str, *, session=None, today: date | None = None) -> int:
    if kind == 'users':
        members = await db.memberships.count_documents({'org_id': org_id}, session=session)
        invites = await db.invitations.count_documents({'org_id': org_id, 'status': 'pending', 'expires_at': {'$gt': utcnow()}}, session=session)
        return members + invites
    if kind == 'customers':
        return await db.customers.count_documents({'org_id': org_id}, session=session)
    if kind == 'invoices_per_month':
        start, end = month_bounds_utc(today or today_ist())
        return await db.invoices.count_documents({'org_id': org_id, 'created_at': {'$gte': start, '$lt': end}}, session=session)
    raise ValueError(kind)


async def ensure_room(org_id: str, kind: str, *, adding: int = 1, session=None, plan_key: str | None = None) -> None:
    """Raise 402 when adding `adding` more of `kind` would pass the plan limit."""
    plan_key = plan_key or await current_plan(org_id, session=session)
    if limit_of(plan_key, kind) is None:
        return
    reason = limit_block(plan_key, kind, await count(org_id, kind, session=session), adding)
    if reason:
        raise HTTPException(PLAN_REQUIRED, reason)


async def ensure_feature(org_id: str, feature: str, *, plan_key: str | None = None) -> str:
    """Raise 402 unless the business's plan includes `feature`; returns the plan key."""
    plan_key = plan_key or await current_plan(org_id)
    reason = feature_block(plan_key, feature)
    if reason:
        raise HTTPException(PLAN_REQUIRED, reason)
    return plan_key


def features(plan_key: str) -> dict[str, bool]:
    return {key: has_feature(plan_key, key) for key, _, _ in FEATURES}


async def usage_snapshot(org_id: str, plan_key: str, phase: str = '') -> dict:
    """Used vs allowed for each counted limit (None = unlimited), for Settings and the upgrade hints."""
    from lib.ai_gateway import current_period  # local import: ai_gateway pulls in the AI provider stack
    out = {kind: {'used': await count(org_id, kind), 'limit': limit_of(plan_key, kind)} for kind in LIMIT_KEYS}
    row = await db.ai_usage_counters.find_one({'org_id': org_id, 'period': current_period()}, {'_id': 0, 'requests': 1}) or {}
    out['ai_requests_per_month'] = {'used': int(row.get('requests', 0)), 'limit': limits_for(plan_key, phase)['ai_requests_per_month']}
    return out
