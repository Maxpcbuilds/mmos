"""Opaque, server-revocable sessions; signed, session-bound CSRF tokens."""
import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request, Response
from passlib.context import CryptContext
from pymongo import ReturnDocument
from lib.db import db

JWT_SECRET = os.environ['JWT_SECRET']
SESSION_COOKIE = 'mx_session'
CSRF_COOKIE = 'mx_csrf'
SESSION_DAYS = 7
_pwd = CryptContext(schemes=['bcrypt_sha256', 'bcrypt'], deprecated='auto')


def now():
    return datetime.now(timezone.utc)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def hash_password(password: str) -> str:
    # SHA256 prehash avoids bcrypt's silent 72-byte password truncation.
    return _pwd.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        return _pwd.verify(password, hashed)
    except (ValueError, TypeError):
        return False


def new_csrf() -> str:
    nonce = secrets.token_urlsafe(32)
    sig = hmac.new(JWT_SECRET.encode(), nonce.encode(), hashlib.sha256).hexdigest()
    return f'{nonce}.{sig}'


def valid_csrf(token: str) -> bool:
    if len(token) > 200 or '.' not in token:
        return False
    nonce, sig = token.rsplit('.', 1)
    expected = hmac.new(JWT_SECRET.encode(), nonce.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig, expected)


# SameSite=None + Partitioned (CHIPS) so cookies survive when the app is embedded in a
# cross-site iframe (e.g. the preview panel). CSRF safety comes from the strict Origin check,
# the signed header token and the session-bound csrf_hash, not from SameSite.
# Written by hand: Python < 3.14's http.cookies cannot emit the Partitioned attribute.
def _cookie(response: Response, name: str, value: str, max_age: int, httponly: bool):
    flags = '; HttpOnly' if httponly else ''
    response.headers.append('set-cookie', f'{name}={value}; Max-Age={max_age}; Path=/; Secure; SameSite=None; Partitioned{flags}')


def csrf_cookie(response: Response, token: str):
    _cookie(response, CSRF_COOKIE, token, SESSION_DAYS * 86400, False)


async def set_session_cookie(response: Response, user: dict, *, session=None, device: str = '', ip: str = ''):
    """device and ip are shown in Settings → Security → Signed-in devices, so people can spot one that isn't theirs."""
    token, csrf = secrets.token_urlsafe(48), new_csrf()
    await db.sessions.insert_one({
        'id': secrets.token_urlsafe(12), 'token_hash': digest(token), 'user_id': user['id'], 'org_id': user['org_id'],
        'token_version': user.get('token_version', 0), 'csrf_hash': digest(csrf), 'device': device[:80], 'ip': ip[:64],
        'created_at': now(), 'expires_at': now() + timedelta(days=SESSION_DAYS),
    }, session=session)
    _cookie(response, SESSION_COOKIE, token, SESSION_DAYS * 86400, True)
    csrf_cookie(response, csrf)


def clear_session_cookie(response: Response):
    for name in (SESSION_COOKIE, CSRF_COOKIE):
        _cookie(response, name, '""', 0, name == SESSION_COOKIE)
        response.delete_cookie(name, path='/', secure=True, samesite='lax')  # legacy unpartitioned cookie


async def rate_limit(key: str, limit: int, seconds: int):
    bucket = int(now().timestamp()) // seconds
    row = await db.rate_limits.find_one_and_update(
        {'_id': digest(f'{key}:{bucket}')},
        {'$inc': {'count': 1}, '$setOnInsert': {'expires_at': now() + timedelta(seconds=seconds * 2)}},
        upsert=True, return_document=ReturnDocument.AFTER,
    )
    if row['count'] > limit:
        raise HTTPException(429, 'Too many attempts. Please try again later.', headers={'Retry-After': str(seconds)})


# While a business is suspended its members can still see who they are, switch to another business,
# sign out and talk to support — every other business endpoint answers 423 with the reason.
SUSPENDED_ALLOWED = frozenset({'/auth/me', '/auth/session', '/auth/logout', '/auth/csrf', '/auth/resend-verification', '/auth/language', '/organizations', '/organizations/switch',
                               '/platform/status'})
SUSPENDED_MESSAGE = 'This business is suspended by MAXIMUMOS. Contact support from the Help page to resolve it.'


def _api_tail(path: str) -> str:
    for prefix in ('/api/v1', '/api'):
        if path.startswith(prefix + '/'):
            return path[len(prefix):]
    return path


def suspended_path_allowed(path: str, method: str = 'GET') -> bool:
    tail = _api_tail(path)
    if tail == '/organizations' and method != 'GET':
        return False  # no creating a fresh business from inside a suspended one
    if method == 'GET' and (tail.startswith('/notifications') or tail in ('/billing/subscription', '/billing/plans')):
        return True  # the bell and plan card keep working so the shell can show the notice cleanly
    if method == 'GET' and tail in ('/organization/export', '/auth/my-data'):
        return True  # people keep the right to a copy of their data while a business is suspended
    return tail in SUSPENDED_ALLOWED or tail.startswith('/support/')


async def get_current_user(request: Request) -> dict:
    token = request.cookies.get(SESSION_COOKIE, '')
    row = await db.sessions.find_one({'token_hash': digest(token), 'expires_at': {'$gt': now()}}) if token else None
    user = await db.users.find_one({'id': row['user_id']}, {'_id': 0}) if row else None
    if not user or row['token_version'] != user.get('token_version', 0) or user.get('disabled'):
        raise HTTPException(401, 'Your session has expired. Please log in again.')
    member = await db.memberships.find_one({'org_id': row['org_id'], 'user_id': user['id']})
    if not member:
        raise HTTPException(401, 'Your business access has changed. Please log in again.')
    org = await db.organizations.find_one({'id': member['org_id']}, {'_id': 0, 'suspension': 1})
    if org and org.get('suspension') and not suspended_path_allowed(request.url.path, request.method):
        raise HTTPException(423, (org['suspension'].get('message') or '').strip() or SUSPENDED_MESSAGE)
    if request.method not in ('GET', 'HEAD', 'OPTIONS'):
        if not hmac.compare_digest(row['csrf_hash'], digest(request.headers.get('X-CSRF-Token', ''))):
            raise HTTPException(403, 'Security token expired. Refresh the page and try again.')
        await rate_limit(f'user:{user["id"]}', 300, 60)
    return {**user, 'org_id': member['org_id'], 'role': member['role'], '_session_hash': row['token_hash']}