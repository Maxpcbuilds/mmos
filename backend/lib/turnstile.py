"""Bot check on sign-up with Cloudflare Turnstile (free, no puzzles for most people, no tracking cookies).

Turned on when both keys are set in the server environment (Cloudflare dashboard → Turnstile → Add widget):
- TURNSTILE_SITE_KEY: public; the sign-up page reads it from /platform/status and shows the check.
- TURNSTILE_SECRET_KEY: secret; used here to ask Cloudflare whether the check passed.
With either missing the check is off (local development, tests).

A failed or missing check refuses the sign-up. If Cloudflare can't be reached (5 s) the sign-up goes ahead and a
warning is logged: the per-address rate limit still applies, and a Cloudflare outage shouldn't stop new customers.
"""

import logging
import os

import httpx
from fastapi import HTTPException

logger = logging.getLogger(__name__)

VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
TIMEOUT = 5.0
MESSAGE = 'The security check didn\'t finish. Please wait for it to complete and try again.'


def site_key() -> str:
    return os.environ.get('TURNSTILE_SITE_KEY', '').strip()


def _secret() -> str:
    return os.environ.get('TURNSTILE_SECRET_KEY', '').strip()


def enabled() -> bool:
    return bool(site_key() and _secret())


async def require_human(token: str | None, ip: str, action: str = 'signup') -> None:
    """Raises 400 unless Cloudflare confirms this token (single use, valid 5 minutes) came from a person."""
    if not enabled():
        return
    if not token:
        raise HTTPException(400, MESSAGE)
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            answer = await client.post(VERIFY_URL, data={'secret': _secret(), 'response': token, 'remoteip': ip})
            answer.raise_for_status()
            result = answer.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning('Turnstile unreachable, sign-up allowed: %s', type(exc).__name__)
        return
    if not result.get('success'):
        logger.info('Turnstile refused: %s', ','.join(result.get('error-codes') or []) or 'no reason')
        raise HTTPException(400, MESSAGE)
    if result.get('action') and result['action'] != action:
        raise HTTPException(400, MESSAGE)
