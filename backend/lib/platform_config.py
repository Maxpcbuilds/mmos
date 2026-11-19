"""Platform-wide switches a super admin changes from the admin console (no code release needed):
an announcement banner, pausing new sign-ups, pausing the AI assistant, and which Gemini models run.

Stored as one document (`platform_config`, _id "global") and cached in memory for a few seconds so
hot paths (every AI call, every sign-up) don't read the database each time. Plan prices and limits
are NOT here on purpose: they must match the Razorpay plans and the public pricing page, so they
change with a code release (lib/plans.py).
"""

import re
import time
from dataclasses import replace

from lib import turnstile
from lib.db import db

CACHE_SECONDS = 15
MODEL_PATTERN = re.compile(r'^gemini-[a-z0-9.\-]{2,60}$')
DEFAULTS = {
    'announcement': {'active': False, 'text': '', 'tone': 'info'},
    'signups_open': True,
    'ai_enabled': True,
    'ai_models': {'small': None, 'large': None},
    'updated_by': None, 'updated_at': None,
}
_cache: dict = {'at': 0.0, 'value': None}


def merge(doc: dict | None) -> dict:
    doc = doc or {}
    return {**DEFAULTS, **{k: v for k, v in doc.items() if k in DEFAULTS}, 'announcement': {**DEFAULTS['announcement'], **(doc.get('announcement') or {})},
            'ai_models': {**DEFAULTS['ai_models'], **(doc.get('ai_models') or {})}}


async def get(fresh: bool = False) -> dict:
    if not fresh and _cache['value'] is not None and time.monotonic() - _cache['at'] < CACHE_SECONDS:
        return _cache['value']
    value = merge(await db.platform_config.find_one({'_id': 'global'}, {'_id': 0}))
    _cache.update(at=time.monotonic(), value=value)
    return value


async def save(changes: dict, *, by: str, at: str) -> dict:
    await db.platform_config.update_one({'_id': 'global'}, {'$set': {**changes, 'updated_by': by, 'updated_at': at}}, upsert=True)
    return await get(fresh=True)


def forget_cache() -> None:
    _cache.update(at=0.0, value=None)


async def ai_config(base):
    """The env AI config with the admin's model overrides applied (frozen dataclass → replace)."""
    models = (await get())['ai_models']
    overrides = {f'{tier}_model': name for tier, name in models.items() if name and MODEL_PATTERN.match(name)}
    return replace(base, **overrides) if overrides else base


def public_status(config: dict) -> dict:
    announcement = config['announcement']
    return {'announcement': announcement if announcement.get('active') and announcement.get('text') else None, 'signups_open': config['signups_open'],
            'turnstile_site_key': turnstile.site_key() if turnstile.enabled() else None}
