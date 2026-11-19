"""Refuses passwords that have already leaked in a data breach somewhere else (Have I Been Pwned "Pwned Passwords").

Attackers try leaked passwords first, so a password found in a breach is as weak as "Password123" no matter how
long it looks. This runs at sign-up and password reset, after the offline rules in lib/common_passwords.py.

Privacy (k-anonymity): the password never leaves the server, and nor does its full hash. We send only the first
5 characters of its SHA-1 hash; the service answers with every leaked hash that starts with them (several hundred,
padded with fake entries so the answer's size gives nothing away), and the comparison happens here.

If the service is slow or down (3 s), the check is skipped and the password is judged by our own rules, so a
sign-up never fails because of it. PWNED_PASSWORD_CHECK=off turns it off (offline development and tests).
"""

import hashlib
import logging
import os

import httpx

logger = logging.getLogger(__name__)

RANGE_URL = 'https://api.pwnedpasswords.com/range/'
TIMEOUT = 3.0
MESSAGE = ("This password has appeared in a data breach on another website, so attackers already have it. "
           "Please choose a different password.")


def enabled() -> bool:
    return os.environ.get('PWNED_PASSWORD_CHECK', 'on').strip().lower() not in ('off', '0', 'false', 'no')


def count_in_answer(answer: str, suffix: str) -> int:
    """How often the hash suffix appears in a range answer ("SUFFIX:COUNT" lines; padding lines have count 0)."""
    suffix = suffix.upper()
    for line in answer.splitlines():
        found, _, count = line.strip().partition(':')
        if found.upper() == suffix:
            try:
                return int(count)
            except ValueError:
                return 0
    return 0


async def times_leaked(password: str) -> int | None:
    """How many times this password appears in known breaches; None when the check is off or unavailable."""
    if not enabled():
        return None
    sha1 = hashlib.sha1(password.encode('utf-8')).hexdigest().upper()  # nosec B324 - the service's format, not for storage
    prefix, suffix = sha1[:5], sha1[5:]
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            answer = await client.get(RANGE_URL + prefix, headers={'Add-Padding': 'true', 'User-Agent': 'MAXIMUMOS-password-check'})
            answer.raise_for_status()
    except httpx.HTTPError as exc:
        logger.warning('Leaked-password check skipped: %s', type(exc).__name__)
        return None
    return count_in_answer(answer.text, suffix)


async def is_leaked(password: str) -> bool:
    return bool(await times_leaked(password))
