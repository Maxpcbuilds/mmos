"""Admin console access: platform roles, mandatory authenticator codes, short sessions, audit trail.

Who is an admin is decided ONLY by the `platform_admins` collection — never by a business role, so no
business owner can make themselves an admin. Admins sign in with their normal MAXIMUMOS password plus
a 6-digit authenticator code (enrolment is forced on first sign-in; recovery codes are shown once).

Sessions are separate from business sessions: cookie `mx_admin`, scoped to /api/admin, 8 hours at
most and 30 minutes idle, bound to a CSRF token, and revoked when the password, the admin role or the
authenticator changes. ADMIN_IP_ALLOWLIST (comma-separated IPs / CIDRs) optionally restricts where
the console can be used from. Every admin action is written to `admin_audit` (append-only).

Roles: super_admin (everything, incl. settings and admins), support (businesses, users, tickets,
suspend/restore), billing (revenue, subscriptions, refunds). Opening one business's details needs a
written reason and is also shown to that business in its own security activity.
"""

import hmac
import ipaddress
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request, Response

from lib.db import db
from lib.http_security import client_ip
from lib.security import digest, rate_limit

ADMIN_COOKIE = 'mx_admin'
PENDING_COOKIE = 'mx_admin_pending'
ADMIN_PATH = '/api/admin'
ROLES = ('super_admin', 'support', 'billing')
ROLE_LABELS = {'super_admin': 'Super admin', 'support': 'Support', 'billing': 'Billing'}
ABSOLUTE = timedelta(hours=8)
IDLE = timedelta(minutes=30)
TOUCH_EVERY = timedelta(seconds=60)
PENDING = timedelta(minutes=10)
MAX_CODE_ATTEMPTS = 5
ACCESS_MINUTES = 30


def now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def ip_allowed(ip: str, env=os.environ) -> bool:
    raw = (env.get('ADMIN_IP_ALLOWLIST') or '').strip()
    if not raw:
        return True
    try:
        address = ipaddress.ip_address(ip)
    except ValueError:
        return False
    for item in raw.split(','):
        item = item.strip()
        if not item:
            continue
        try:
            if address in ipaddress.ip_network(item, strict=False):
                return True
        except ValueError:
            continue
    return False


def guard_ip(request: Request) -> str:
    ip = client_ip(request)
    if not ip_allowed(ip):
        raise HTTPException(403, 'The admin console is not available from this network.')
    return ip


def _cookie(response: Response, name: str, value: str, max_age: int, path: str) -> None:
    response.headers.append('set-cookie', f'{name}={value}; Max-Age={max_age}; Path={path}; Secure; HttpOnly; SameSite=Strict')


def clear_cookies(response: Response) -> None:
    _cookie(response, ADMIN_COOKIE, '""', 0, ADMIN_PATH)
    _cookie(response, PENDING_COOKIE, '""', 0, ADMIN_PATH)


# ---------- step 1: password checked, waiting for the authenticator code ----------

async def start_pending(response: Response, user_id: str, ip: str) -> None:
    token = secrets.token_urlsafe(32)
    await db.admin_pending.insert_one({'token_hash': digest(token), 'user_id': user_id, 'ip': ip, 'attempts': 0,
                                       'created_at': now(), 'expires_at': now() + PENDING})
    _cookie(response, PENDING_COOKIE, token, int(PENDING.total_seconds()), ADMIN_PATH)


async def pending_from(request: Request) -> dict:
    token = request.cookies.get(PENDING_COOKIE, '')
    row = await db.admin_pending.find_one({'token_hash': digest(token), 'expires_at': {'$gt': now()}}) if token else None
    if not row:
        raise HTTPException(401, 'Your sign-in step expired. Please enter your email and password again.')
    if row['attempts'] >= MAX_CODE_ATTEMPTS:
        await db.admin_pending.delete_one({'token_hash': row['token_hash']})
        raise HTTPException(429, 'Too many wrong codes. Please sign in again.')
    return row


async def count_attempt(row: dict) -> None:
    await db.admin_pending.update_one({'token_hash': row['token_hash']}, {'$inc': {'attempts': 1}})


# ---------- step 2: full admin session ----------

async def start_session(response: Response, *, user: dict, admin: dict, ip: str, user_agent: str, csrf_token: str) -> None:
    token = secrets.token_urlsafe(48)
    await db.admin_sessions.insert_one({
        'token_hash': digest(token), 'user_id': user['id'], 'token_version': user.get('token_version', 0), 'admin_version': admin.get('version', 0),
        'csrf_hash': digest(csrf_token), 'ip': ip, 'user_agent': user_agent[:200], 'created_at': now(), 'last_seen_at': now(),
        'expires_at': now() + ABSOLUTE,
    })
    _cookie(response, ADMIN_COOKIE, token, int(ABSOLUTE.total_seconds()), ADMIN_PATH)
    _cookie(response, PENDING_COOKIE, '""', 0, ADMIN_PATH)


async def end_session(request: Request, response: Response) -> None:
    token = request.cookies.get(ADMIN_COOKIE, '')
    if token:
        await db.admin_sessions.delete_one({'token_hash': digest(token)})
    clear_cookies(response)


async def _session(request: Request) -> tuple[dict, dict, dict]:
    token = request.cookies.get(ADMIN_COOKIE, '')
    row = await db.admin_sessions.find_one({'token_hash': digest(token), 'expires_at': {'$gt': now()}}) if token else None
    if not row or _aware(row['last_seen_at']) + IDLE < now():
        if row:
            await db.admin_sessions.delete_one({'token_hash': row['token_hash']})
        raise HTTPException(401, 'Your admin session has ended. Please sign in again.')
    user = await db.users.find_one({'id': row['user_id']}, {'_id': 0})
    admin = await db.platform_admins.find_one({'user_id': row['user_id'], 'active': True}, {'_id': 0})
    if not user or user.get('disabled') or not admin or row['token_version'] != user.get('token_version', 0) \
            or row.get('admin_version', 0) != admin.get('version', 0) or not admin.get('mfa_enabled'):
        await db.admin_sessions.delete_one({'token_hash': row['token_hash']})
        raise HTTPException(401, 'Your admin access has changed. Please sign in again.')
    return row, user, admin


async def get_admin(request: Request) -> dict:
    guard_ip(request)
    row, user, admin = await _session(request)
    if request.method not in ('GET', 'HEAD', 'OPTIONS'):
        if not hmac.compare_digest(row['csrf_hash'], digest(request.headers.get('X-CSRF-Token', ''))):
            raise HTTPException(403, 'Security token expired. Refresh the page and try again.')
        await rate_limit(f'admin:{user["id"]}', 120, 60)
    if _aware(row['last_seen_at']) + TOUCH_EVERY < now():
        await db.admin_sessions.update_one({'token_hash': row['token_hash']}, {'$set': {'last_seen_at': now()}})
    return {'user_id': user['id'], 'email': user['email'], 'name': user.get('name', ''), 'role': admin['role'],
            'ip': client_ip(request), '_session_hash': row['token_hash'], 'expires_at': _aware(row['expires_at']).isoformat()}


async def refresh_csrf(request: Request, csrf_token: str) -> None:
    token = request.cookies.get(ADMIN_COOKIE, '')
    if token:
        await db.admin_sessions.update_one({'token_hash': digest(token), 'expires_at': {'$gt': now()}}, {'$set': {'csrf_hash': digest(csrf_token)}})


def require_admin(*roles: str):
    """Dependency: a signed-in admin whose platform role is one of `roles` (super_admin always passes)."""
    from fastapi import Depends

    async def dependency(admin: dict = Depends(get_admin)):
        if admin['role'] != 'super_admin' and admin['role'] not in roles:
            raise HTTPException(403, f'Your admin role ({ROLE_LABELS[admin["role"]]}) does not include this.')
        return admin
    return dependency


# ---------- audit & support access ----------

async def admin_audit(admin: dict | None, action: str, *, target_type: str | None = None, target_id: str | None = None,
                      org_id: str | None = None, reason: str | None = None, detail: str = '', ip: str | None = None) -> None:
    await db.admin_audit.insert_one({
        'id': str(uuid.uuid4()), 'admin_user_id': admin['user_id'] if admin else None, 'admin_email': admin['email'] if admin else None,
        'action': action, 'target_type': target_type, 'target_id': target_id, 'org_id': org_id, 'reason': (reason or '')[:300] or None,
        'detail': detail[:300], 'ip': ip or (admin or {}).get('ip'), 'at': now().isoformat(),
    })


async def active_access(admin: dict, org_id: str) -> dict | None:
    return await db.admin_access_grants.find_one({'admin_user_id': admin['user_id'], 'org_id': org_id, 'expires_at': {'$gt': now().isoformat()}},
                                                 {'_id': 0}, sort=[('expires_at', -1)])


async def bootstrap_from_env(env=os.environ) -> str | None:
    """First super admin: PLATFORM_ADMIN_BOOTSTRAP_EMAIL names an existing, verified MAXIMUMOS account.
    Used only while no admin exists at all, so the variable can't add admins later."""
    email = (env.get('PLATFORM_ADMIN_BOOTSTRAP_EMAIL') or '').strip().lower()
    if not email or await db.platform_admins.count_documents({}, limit=1):
        return None
    user = await db.users.find_one({'email': email, 'email_verified': True}, {'_id': 0, 'id': 1})
    if not user:
        return None
    await db.platform_admins.insert_one({'user_id': user['id'], 'role': 'super_admin', 'active': True, 'version': 0, 'mfa_enabled': False,
                                         'created_at': now().isoformat(), 'created_by': 'bootstrap'})
    await admin_audit(None, 'admin.bootstrapped', target_type='user', target_id=user['id'], detail=email)
    return user['id']
