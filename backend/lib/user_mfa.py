"""Two-step sign-in for business accounts (owners, admins, staff, accountants). Optional; each person turns it on
in Settings → Security.

Sign-in: email + password → when two-step is on, a 10-minute pending step (cookie mx_mfa_pending; 5 wrong codes
and they start again; at most 20 code tries per person per 15 minutes) → a 6-digit authenticator code or a
single-use recovery code → the normal session.

Stored on the user: `mfa_enabled`, `mfa_secret` and `mfa_pending_secret` (sealed with lib/secretbox.py's user key),
`mfa_last_step` (a code can't be used twice) and `recovery_hashes` (SHA-256; the codes are shown once).
Turning it on signs out the person's other devices. Turning it off or making new recovery codes needs the password
and a current code. A lost phone and lost codes: MAXIMUMOS support resets it from the admin console (audit-logged
and shown in the business's security activity).
"""

import secrets
import time
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request, Response

from lib import secretbox, totp
from lib.db import db
from lib.security import _cookie, digest, rate_limit

PENDING_COOKIE = 'mx_mfa_pending'
PENDING = timedelta(minutes=10)
MAX_CODE_ATTEMPTS = 5
ISSUER = 'MAXIMUMOS'
CLEARED = {'mfa_enabled': False, 'mfa_secret': None, 'mfa_pending_secret': None, 'mfa_last_step': None, 'recovery_hashes': [], 'mfa_enabled_at': None}


def now() -> datetime:
    return datetime.now(timezone.utc)


def seal(secret: str) -> str:
    return secretbox.seal(secret, purpose=secretbox.USER_PURPOSE)


def open_sealed(sealed: str) -> str:
    try:
        return secretbox.open_sealed(sealed, purpose=secretbox.USER_PURPOSE)
    except secretbox.SecretUnreadable as exc:
        raise HTTPException(409, 'Your two-step sign-in needs to be set up again. Contact MAXIMUMOS support from the Help page.') from exc


def status(user: dict) -> dict:
    return {'enabled': bool(user.get('mfa_enabled')), 'enabled_at': user.get('mfa_enabled_at'),
            'recovery_codes_left': len(user.get('recovery_hashes') or []) if user.get('mfa_enabled') else 0}


# ---------- sign-in: password checked, waiting for the code ----------

async def start_pending(response: Response, user: dict, ip: str) -> None:
    token = secrets.token_urlsafe(32)
    await db.mfa_pending.insert_one({'token_hash': digest(token), 'user_id': user['id'], 'token_version': user.get('token_version', 0),
                                     'ip': ip, 'attempts': 0, 'created_at': now(), 'expires_at': now() + PENDING})
    _cookie(response, PENDING_COOKIE, token, int(PENDING.total_seconds()), True)


def clear_pending_cookie(response: Response) -> None:
    _cookie(response, PENDING_COOKIE, '""', 0, True)


async def pending_from(request: Request) -> dict:
    token = request.cookies.get(PENDING_COOKIE, '')
    row = await db.mfa_pending.find_one({'token_hash': digest(token), 'expires_at': {'$gt': now()}}) if token else None
    if not row:
        raise HTTPException(401, 'Your sign-in step expired. Please enter your email and password again.')
    if row['attempts'] >= MAX_CODE_ATTEMPTS:
        await db.mfa_pending.delete_one({'token_hash': row['token_hash']})
        raise HTTPException(429, 'Too many wrong codes. Please sign in again.')
    return row


async def end_pending(row: dict) -> None:
    await db.mfa_pending.delete_one({'token_hash': row['token_hash']})


# ---------- checking a code ----------

async def check(user: dict, *, code: str | None, recovery_code: str | None, wrong: int = 401) -> str:
    """Accepts a current authenticator code or an unused recovery code; returns which one was used.
    A wrong code raises `wrong`: 401 on the sign-in page, 400 inside the app (where a 401 means "signed out").
    Every try counts toward 20 per person per 15 minutes."""
    await rate_limit(f'mfa-code:{user["id"]}', 20, 900)
    if recovery_code:
        hashed = totp.hash_recovery(recovery_code)
        # $pull with the hash in the filter: two requests racing with the same code can't both succeed.
        used = await db.users.update_one({'id': user['id'], 'mfa_enabled': True, 'recovery_hashes': hashed},
                                         {'$pull': {'recovery_hashes': hashed}, '$set': {'mfa_recovery_used_at': now().isoformat()}})
        if not used.modified_count:
            raise HTTPException(wrong, "That recovery code isn't valid or was already used.")
        return 'recovery'
    step = totp.verify(open_sealed(user['mfa_secret']), code or '', time.time(), user.get('mfa_last_step'))
    if step is None:
        raise HTTPException(wrong, "That code didn't match. Check your authenticator app and try again.")
    # Only move forward: a code from a step at or before the last one used is refused (replay).
    moved = await db.users.update_one({'id': user['id'], '$or': [{'mfa_last_step': None}, {'mfa_last_step': {'$lt': step}}]},
                                      {'$set': {'mfa_last_step': step}})
    if not moved.modified_count:
        raise HTTPException(wrong, 'That code was already used. Wait for the next one.')
    return 'code'


# ---------- setting it up ----------

async def begin_setup(user: dict) -> dict:
    secret = totp.new_secret()  # a fresh secret on every attempt; only kept once a valid code confirms it
    await db.users.update_one({'id': user['id']}, {'$set': {'mfa_pending_secret': seal(secret)}})
    return {'secret': secret, 'otpauth_uri': totp.otpauth_uri(secret, user['email'], issuer=ISSUER)}


async def confirm_setup(user: dict, code: str) -> list[str]:
    sealed = user.get('mfa_pending_secret')
    if not sealed:
        raise HTTPException(409, 'Start again: choose "Turn on two-step sign-in" to get a new QR code.')
    await rate_limit(f'mfa-code:{user["id"]}', 20, 900)
    step = totp.verify(open_sealed(sealed), code, time.time())
    if step is None:
        raise HTTPException(400, "That code didn't match. Scan the QR code again and enter the 6-digit code it shows.")
    codes = totp.new_recovery_codes()
    done = await db.users.update_one({'id': user['id'], 'mfa_pending_secret': sealed}, {'$set': {
        'mfa_enabled': True, 'mfa_secret': sealed, 'mfa_pending_secret': None, 'mfa_last_step': step, 'mfa_enabled_at': now().isoformat(),
        'recovery_hashes': [totp.hash_recovery(c) for c in codes]}})
    if not done.modified_count:
        raise HTTPException(409, 'Start again: choose "Turn on two-step sign-in" to get a new QR code.')
    return codes


async def new_recovery_codes(user: dict) -> list[str]:
    codes = totp.new_recovery_codes()
    await db.users.update_one({'id': user['id']}, {'$set': {'recovery_hashes': [totp.hash_recovery(c) for c in codes]}})
    return codes


async def turn_off(user_id: str) -> None:
    await db.users.update_one({'id': user_id}, {'$set': CLEARED})
