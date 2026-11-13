"""Admin console sign-in: password → authenticator code (enrolment forced on first sign-in) → admin session.

Mounted at /api/admin/auth (never under /api/v1, never aliased). See lib/admin_auth.py for the rules.
"""

import asyncio
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from lib import admin_auth, secretbox, totp
from lib.admin_auth import ROLE_LABELS, admin_audit, get_admin, guard_ip
from lib.db import db
from lib.security import CSRF_COOKIE, csrf_cookie, new_csrf, rate_limit, valid_csrf, verify_password
from models.admin import AdminLoginIn, AdminLoginOut, AdminMeOut, AdminMfaIn, AdminMfaOut, AdminSessionOut
from models.auth import CsrfOut, MessageOut

router = APIRouter(prefix='/auth', tags=['admin-auth'])
GENERIC = 'Email or password is incorrect, or this account has no admin access.'


def _me(admin: dict, row: dict, expires_at: str) -> dict:
    return {'user_id': admin['user_id'] if 'user_id' in admin else row['user_id'], 'email': admin['email'], 'name': admin.get('name', ''),
            'role': row['role'], 'role_label': ROLE_LABELS[row['role']], 'expires_at': expires_at, 'recovery_codes_left': len(row.get('recovery_hashes') or [])}


@router.get('/csrf', response_model=CsrfOut)
async def csrf(request: Request, response: Response):
    guard_ip(request)
    token = request.cookies.get(CSRF_COOKIE, '')
    if not valid_csrf(token):
        token = new_csrf()
        csrf_cookie(response, token)
        await admin_auth.refresh_csrf(request, token)
    return CsrfOut(token=token)


@router.post('/login', response_model=AdminLoginOut)
async def login(body: AdminLoginIn, request: Request, response: Response):
    ip = guard_ip(request)
    email = body.email.lower()
    await rate_limit(f'admin-login-ip:{ip}', 20, 900)
    await rate_limit(f'admin-login:{email}', 10, 900)
    if not await db.platform_admins.count_documents({}, limit=1):
        await admin_auth.bootstrap_from_env()  # first super admin can sign up after the server started
    user = await db.users.find_one({'email': email}, {'_id': 0})
    ok = bool(user) and await asyncio.to_thread(verify_password, body.password, user['password_hash'])
    admin = await db.platform_admins.find_one({'user_id': user['id'], 'active': True}, {'_id': 0}) if ok else None
    if not ok or not admin or user.get('disabled') or not user.get('email_verified'):
        await admin_audit(None, 'admin.login_failed', target_type='email', detail=email, ip=ip)
        raise HTTPException(401, GENERIC)
    await admin_auth.start_pending(response, user['id'], ip)
    if admin.get('mfa_enabled'):
        return AdminLoginOut(step='verify')
    secret = totp.new_secret()  # a fresh secret on every enrolment attempt; only confirmed with a valid code
    await db.platform_admins.update_one({'user_id': user['id']}, {'$set': {'mfa_pending_secret': secretbox.seal(secret)}})
    return AdminLoginOut(step='enroll', secret=secret, otpauth_uri=totp.otpauth_uri(secret, email))


@router.post('/mfa', response_model=AdminMfaOut)
async def mfa(body: AdminMfaIn, request: Request, response: Response):
    ip = guard_ip(request)
    pending = await admin_auth.pending_from(request)
    user = await db.users.find_one({'id': pending['user_id']}, {'_id': 0})
    admin = await db.platform_admins.find_one({'user_id': pending['user_id'], 'active': True}, {'_id': 0})
    if not user or not admin or user.get('disabled'):
        raise HTTPException(401, GENERIC)
    await admin_auth.count_attempt(pending)
    updates: dict = {}
    recovery_codes = None
    if admin.get('mfa_enabled'):
        if body.recovery_code:
            hashed = totp.hash_recovery(body.recovery_code)
            if hashed not in (admin.get('recovery_hashes') or []):
                await admin_audit({'user_id': user['id'], 'email': user['email']}, 'admin.mfa_failed', detail='recovery code', ip=ip)
                raise HTTPException(401, "That recovery code isn't valid or was already used.")
            await db.platform_admins.update_one({'user_id': user['id']}, {'$pull': {'recovery_hashes': hashed}})
            updates['last_recovery_used_at'] = admin_auth.now().isoformat()
        else:
            try:
                secret = secretbox.open_sealed(admin['mfa_secret'])
            except secretbox.SecretUnreadable as exc:
                raise HTTPException(409, 'Your authenticator needs to be set up again. Ask a super admin to reset it.') from exc
            step = totp.verify(secret, body.code or '', time.time(), admin.get('mfa_last_step'))
            if step is None:
                await admin_audit({'user_id': user['id'], 'email': user['email']}, 'admin.mfa_failed', detail='code', ip=ip)
                raise HTTPException(401, "That code didn't match. Check your authenticator app and try again.")
            updates['mfa_last_step'] = step
    else:
        sealed = admin.get('mfa_pending_secret')
        if not sealed:
            raise HTTPException(401, 'Please sign in again to set up your authenticator.')
        secret = secretbox.open_sealed(sealed)
        step = totp.verify(secret, body.code or '', time.time())
        if step is None:
            raise HTTPException(401, "That code didn't match. Scan the QR code again and enter the 6-digit code it shows.")
        recovery_codes = totp.new_recovery_codes()
        updates.update(mfa_enabled=True, mfa_secret=sealed, mfa_pending_secret=None, mfa_last_step=step, mfa_enabled_at=admin_auth.now().isoformat(),
                       recovery_hashes=[totp.hash_recovery(code) for code in recovery_codes])
    updates['last_sign_in_at'] = admin_auth.now().isoformat()
    await db.platform_admins.update_one({'user_id': user['id']}, {'$set': updates})
    await db.admin_pending.delete_one({'token_hash': pending['token_hash']})
    fresh = await db.platform_admins.find_one({'user_id': user['id']}, {'_id': 0})
    await admin_auth.start_session(response, user=user, admin=fresh, ip=ip, user_agent=request.headers.get('user-agent', ''),
                                   csrf_token=request.headers.get('X-CSRF-Token', ''))
    who = {'user_id': user['id'], 'email': user['email'], 'name': user.get('name', '')}
    await admin_audit(who, 'admin.mfa_enrolled' if recovery_codes else 'admin.signed_in', ip=ip,
                      detail='recovery code used' if body.recovery_code and not recovery_codes else '')
    expires = (admin_auth.now() + admin_auth.ABSOLUTE).isoformat()
    return {'admin': _me(who, fresh, expires), 'recovery_codes': recovery_codes}


@router.get('/session', response_model=AdminSessionOut)
async def session(request: Request):
    """Always 200: who is signed in to the console, or nobody (keeps the browser console free of 401s)."""
    guard_ip(request)
    try:
        admin = await get_admin(request)
    except HTTPException as exc:
        if exc.status_code == 401:
            return {'admin': None}
        raise
    row = await db.platform_admins.find_one({'user_id': admin['user_id']}, {'_id': 0})
    return {'admin': _me(admin, row, admin['expires_at'])}


@router.get('/me', response_model=AdminMeOut)
async def me(admin: dict = Depends(get_admin)):
    row = await db.platform_admins.find_one({'user_id': admin['user_id']}, {'_id': 0})
    return _me(admin, row, admin['expires_at'])


@router.post('/logout', response_model=MessageOut)
async def logout(request: Request, response: Response):
    try:
        admin = await get_admin(request)
        await admin_audit(admin, 'admin.signed_out')
    except HTTPException:
        pass
    await admin_auth.end_session(request, response)
    return MessageOut(message='Signed out')
