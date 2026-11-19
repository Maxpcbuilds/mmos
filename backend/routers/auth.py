import asyncio
import hashlib
import json
import logging
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from html import escape

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pymongo.errors import DuplicateKeyError

from lib import data_export, devices, legal, passkeys, platform_config, pwned, turnstile, user_mfa
from lib.audit import audit
from lib.billing import history_entry, trial_document, trial_label
from lib.dates import today_iso
from lib.db import db, transaction
from lib.http_security import client_ip, public_origin
from lib.tenancy import manage_business
from lib.email import EMAIL_FROM_NAME, send_email
from lib.security import SESSION_COOKIE, CSRF_COOKIE, csrf_cookie, new_csrf, valid_csrf, digest, rate_limit, clear_session_cookie, get_current_user, hash_password, set_session_cookie, verify_password
from models.auth import (
    AuditEvent, CsrfOut, DeviceSessionOut, ForgotIn, LanguageIn, LoginIn, MeOut, MessageOut, MfaChallengeOut, MfaCodeIn, MfaCodesOut, MfaConfirmIn,
    MfaPasswordIn, MfaProtectedIn, MfaSetupOut, MfaStatusOut, Organization, PasskeyCredentialIn, PasskeyOptionsOut, PasskeyOut, PasskeyRemoveIn,
    RegisterIn, ResetIn, SessionOut, SignOutDeviceIn, SignedOutOut, TokenIn, UserOut,
)

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)

MAX_FAILED_LOGINS = 5  # wrong passwords for one email from one address, per LOCK_MINUTES
# ...and from all addresses together: stops slow guessing spread over many networks. Someone could use this to pause
# an owner's sign-in for 15 minutes, but "Forgot password" always works and clears it (reset_password below).
MAX_ACCOUNT_FAILURES = 30
LOCK_MINUTES = 15
TOKEN_MINUTES = {"reset": 30, "verify": 24 * 60, "secure": 24 * 60}  # secure: the "This wasn't me" link in a new sign-in email
MAX_EMAILS_PER_HOUR = 3
_background: set[asyncio.Task] = set()


def _now() -> datetime:
    return datetime.now(timezone.utc)


_client_ip = client_ip  # shared with the admin console (lib/http_security.py)


def fy_label(today: datetime) -> str:
    start = today.year if today.month >= 4 else today.year - 1
    return f"FY {start}-{str(start + 1)[-2:]}"


def org_out(org: dict) -> Organization:
    today = datetime.fromisoformat(today_iso("Asia/Kolkata"))
    suspension = org.get("suspension") or None
    fields = {k: v for k, v in org.items() if k in Organization.model_fields and k not in ("suspended", "suspended_message")}
    return Organization(**fields, fy_label=fy_label(today), suspended=bool(suspension),
                        suspended_message=((suspension or {}).get("message") or "").strip())


async def me_out(user: dict) -> MeOut:
    org = await db.organizations.find_one({"id": user["org_id"]}, {"_id": 0})
    if not org:
        raise HTTPException(status_code=401, detail="Please log in")
    return MeOut(user=UserOut(**{k: user[k] for k in UserOut.model_fields if k in user}), organization=org_out(org), today=today_iso("Asia/Kolkata"))


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def _issue_token(user: dict, kind: str) -> str | None:
    """Create a single-use emailed token; returns None when the hourly email limit is hit."""
    try:
        await rate_limit(f'email:{kind}:{user["id"]}', MAX_EMAILS_PER_HOUR, 3600)
    except HTTPException:
        return None
    token = secrets.token_urlsafe(32)
    await db.password_resets.insert_one({
        "token_hash": _hash(token), "user_id": user["id"], "kind": kind, "used": False,
        "created_at": _now(), "expires_at": _now() + timedelta(minutes=TOKEN_MINUTES[kind]),
    })
    return token


async def _consume_token(token: str, kind: str | tuple[str, ...], session) -> dict:
    kinds = [kind] if isinstance(kind, str) else list(kind)
    rec = await db.password_resets.find_one_and_update(
        {"token_hash": _hash(token), "kind": {"$in": kinds}, "used": False, "expires_at": {"$gt": _now()}},
        {"$set": {"used": True}},
        session=session,
    )
    if not rec:
        raise HTTPException(status_code=400, detail="This link is invalid or has expired. Please request a new one.")
    return rec


def _email_html(name: str, intro: str, button: str, link: str, footnote: str) -> str:
    return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:24px;font-family:Arial,sans-serif;color:#0f172a">'
        f'<p style="font-size:18px;font-weight:bold;margin:0 0 16px">{escape(EMAIL_FROM_NAME)}</p>'
        f'<p style="font-size:15px">Hi {escape(name)},</p>'
        f'<p>{intro}</p>'
        f'<p><a href="{escape(link)}" style="display:inline-block;background:#0ea5e9;color:#0b0f19;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">{escape(button)}</a></p>'
        f'<p style="font-size:13px;color:#475569">{footnote}</p>'
        f'<p style="font-size:12px;color:#94a3b8">Sent by {escape(EMAIL_FROM_NAME)}. We never ask for your password or card details by email.</p>'
        '</td></tr></table>'
    )


def _link(path: str, token: str) -> str:
    return f"{public_origin()}{path}?token={token}"


async def _send_verification(user: dict) -> bool:
    token = await _issue_token(user, "verify")
    if not token:
        return False
    html = _email_html(
        user["name"],
        f"Welcome to {escape(EMAIL_FROM_NAME)}! Please confirm this is your email address.",
        "Verify my email",
        _link("/verify-email", token),
        "This link works once and expires in 24 hours. If you didn't create an account, you can ignore this email.",
    )
    try:
        await send_email(to=user["email"], subject=f"Verify your {EMAIL_FROM_NAME} email", html=html)
        return True
    except HTTPException as e:
        logger.warning("Verification email not sent: %s", e.detail)
        await db.users.update_one({'id': user['id']}, {'$set': {'verification_delivery': 'failed'}})
        return False


@router.post("/register", response_model=MeOut, status_code=201)
async def register(body: RegisterIn, request: Request, response: Response, background: BackgroundTasks):
    await rate_limit(f'register-ip:{_client_ip(request)}', 100, 3600)
    email = body.email.lower()
    if not (await platform_config.get())['signups_open'] and not await db.invitations.find_one({'email': email, 'status': 'pending'}, {'_id': 1}):
        raise HTTPException(403, 'New sign-ups are paused for a short while. Please try again later — existing accounts and team invitations still work.')
    await turnstile.require_human(body.captcha, _client_ip(request))
    if await db.users.find_one({"email": email}, {"_id": 1}):
        raise HTTPException(status_code=409, detail="An account with this email already exists. Try logging in.")
    if await pwned.is_leaked(body.password):
        raise HTTPException(400, pwned.MESSAGE)
    now = _now().isoformat()
    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    org = {
        "id": org_id, "name": body.business_name.strip(), "legal_name": "", "gstin": body.gstin,
        "pan": body.gstin[2:12] if body.gstin else "", "state_code": body.gstin[:2] if body.gstin else "",
        "city": "", "address": "", "business_type": body.business_type, "plan": 'free', 'currency': 'INR', 'timezone': 'Asia/Kolkata',
        "owner_user_id": user_id, "created_at": now,
    }
    user = {
        "id": user_id, "org_id": org_id, "name": body.owner_name.strip(), "email": email, "role": "owner",
        "email_verified": False, "password_hash": await asyncio.to_thread(hash_password, body.password), "token_version": 0, "created_at": now, 'memberships_migrated': True,
        'consents': [legal.consent_record(_client_ip(request), now)],  # what they agreed to at sign-up (DPDP Act consent record)
    }
    if body.language:
        user['language'] = body.language
    async def create(session):
        await db.users.insert_one(dict(user), session=session)
        await db.organizations.insert_one(dict(org), session=session)
        await db.memberships.insert_one({'id': str(uuid.uuid4()), 'user_id': user_id, 'org_id': org_id, 'role': 'owner', 'created_at': now}, session=session)
        subscription = {'id': str(uuid.uuid4()), 'org_id': org_id, 'plan': 'free', 'status': 'active', 'currency': 'INR', 'gateway': None, 'current_period_end': None, 'cancel_at_period_end': False}
        started = _now()  # every new business starts the 14-day Starter trial (no card), then moves to Free unless it picks a plan
        trial = trial_document(user_id, started)
        subscription.update({'status': 'trialing', 'trial': trial, 'history': [history_entry('trial.started', f'{trial_label(trial)} at sign-up', at=started)]})
        await db.subscriptions.insert_one(subscription, session=session)
        await audit(org_id, user_id, 'account.created', f"Business '{org['name']}' created", session=session)
        await set_session_cookie(response, user, session=session, device=devices.label(request.headers.get('user-agent', '')), ip=_client_ip(request))
    try:
        await transaction(create)
    except DuplicateKeyError:
        raise HTTPException(status_code=409, detail="An account with this email already exists. Try logging in.")
    await devices.recognise(request, response, user, _client_ip(request))  # the first device: remembered, no email
    background.add_task(_send_verification, user)
    return await me_out(user)


async def _new_device_email(user: dict, device: dict, at: datetime) -> None:
    token = await _issue_token(user, "secure")  # None after 3 alerts in an hour: the email still goes, without the button
    html = devices.alert_html(EMAIL_FROM_NAME, user['name'], device, at, _link('/reset-password', token) if token else None)
    try:
        await send_email(to=user['email'], subject=f'New sign-in to your {EMAIL_FROM_NAME} account', html=html)
    except HTTPException as e:
        logger.warning('New sign-in email not sent: %s', e.detail)


async def _signed_in(request: Request, response: Response, background: BackgroundTasks, user: dict, ip: str, detail: str) -> None:
    """The last step of every sign-in: a fresh session, the device remembered, and an email if the device is new."""
    device = await devices.recognise(request, response, user, ip)
    await audit(user["org_id"], user["id"], "login.success", detail)
    if device['new']:
        await audit(user["org_id"], user["id"], "login.new_device", f"{device['label']} · {ip}")
        background.add_task(_new_device_email, user, device, _now())
    await db.sessions.delete_one({'token_hash': digest(request.cookies.get(SESSION_COOKIE, ''))})
    await set_session_cookie(response, user, device=device['label'], ip=ip)


@router.post("/login", response_model=MeOut | MfaChallengeOut)
async def login(body: LoginIn, request: Request, response: Response, background: BackgroundTasks):
    """Email + password. With two-step sign-in on, the answer is {mfa_required: true} and the code goes to /auth/login/mfa."""
    client_ip = _client_ip(request)
    await rate_limit(f'login-ip:{client_ip}', 150, 900)
    email = body.email.lower()
    since = _now() - timedelta(minutes=LOCK_MINUTES)
    # Two caps: a few tries per email from one address, and a higher cap per email from all addresses together.
    failures = await db.login_attempts.count_documents({"email": email, "client_ip": client_ip, "at": {"$gte": since}})
    account_failures = await db.login_attempts.count_documents({"email": email, "at": {"$gte": since}})
    if failures >= MAX_FAILED_LOGINS or account_failures >= MAX_ACCOUNT_FAILURES:
        raise HTTPException(status_code=429, detail=f"Too many attempts. Please wait {LOCK_MINUTES} minutes or reset your password.")
    user = await db.users.find_one({"email": email}, {"_id": 0})
    if not user or not await asyncio.to_thread(verify_password, body.password, user['password_hash']):
        await db.login_attempts.insert_one({"email": email, "client_ip": client_ip, "at": _now()})
        if user:
            await audit(user["org_id"], user["id"], "login.failed", "Wrong password")
            if account_failures + 1 == MAX_ACCOUNT_FAILURES:
                await audit(user["org_id"], user["id"], "login.locked",
                            f"{MAX_ACCOUNT_FAILURES} wrong passwords in {LOCK_MINUTES} minutes from different places; sign-in paused for {LOCK_MINUTES} minutes")
        raise HTTPException(status_code=401, detail="Email or password is incorrect")
    await db.login_attempts.delete_many({"email": email, "client_ip": client_ip})
    if user.get("disabled"):
        raise HTTPException(403, "This account has been disabled. Contact MAXIMUMOS support.")
    membership = await db.memberships.find_one({'user_id': user['id']}, sort=[('created_at', 1)])
    if not membership:
        raise HTTPException(403, 'No business membership is available. Contact your business owner.')
    if user.get('mfa_enabled'):
        await user_mfa.start_pending(response, user, client_ip)
        return MfaChallengeOut()
    user.update(org_id=membership['org_id'], role=membership['role'])
    await _signed_in(request, response, background, user, client_ip, '')
    return await me_out(user)


@router.post("/login/mfa", response_model=MeOut)
async def login_mfa(body: MfaCodeIn, request: Request, response: Response, background: BackgroundTasks):
    """Second step of signing in: the authenticator code (or a recovery code) after a correct password."""
    pending = await user_mfa.pending_from(request)
    user = await db.users.find_one({'id': pending['user_id']}, {'_id': 0})
    membership = await db.memberships.find_one({'user_id': pending['user_id']}, sort=[('created_at', 1)]) if user else None
    if not user or not membership or user.get('disabled') or not user.get('mfa_enabled') or user.get('token_version', 0) != pending['token_version']:
        await user_mfa.end_pending(pending)  # password changed, account disabled or two-step reset since the password step
        raise HTTPException(401, 'Your sign-in step expired. Please enter your email and password again.')
    await db.mfa_pending.update_one({'token_hash': pending['token_hash']}, {'$inc': {'attempts': 1}})
    try:
        used = await user_mfa.check(user, code=body.code, recovery_code=body.recovery_code)
    except HTTPException as exc:
        if exc.status_code == 401:
            await audit(membership['org_id'], user['id'], 'login.failed', 'Wrong recovery code' if body.recovery_code else 'Wrong two-step code')
        raise
    await user_mfa.end_pending(pending)
    user_mfa.clear_pending_cookie(response)
    user.update(org_id=membership['org_id'], role=membership['role'])
    await _signed_in(request, response, background, user, _client_ip(request), 'Used a recovery code' if used == 'recovery' else 'With two-step code')
    return await me_out(user)


@router.post("/logout", response_model=MessageOut)
async def logout(request: Request, response: Response):
    if request.cookies.get(SESSION_COOKIE):
        try:
            user = await get_current_user(request)
            await audit(user["org_id"], user["id"], "logout")
        except HTTPException as exc:
            if exc.status_code != 401:
                raise
        await db.sessions.delete_one({'token_hash': digest(request.cookies[SESSION_COOKIE])})
    clear_session_cookie(response)
    return MessageOut(message="Signed out")


@router.get("/sessions", response_model=list[DeviceSessionOut])
async def device_sessions(user: dict = Depends(get_current_user)):
    """Where this person is signed in (Settings → Security), newest first; this device is marked."""
    rows = await db.sessions.find({'user_id': user['id'], 'expires_at': {'$gt': _now()}}, {'_id': 0}).sort('created_at', -1).to_list(50)
    return [DeviceSessionOut(id=r.get('id') or '', device=r.get('device') or 'Earlier sign-in', ip=r.get('ip') or '',
                             signed_in_at=r['created_at'], current=r['token_hash'] == user['_session_hash']) for r in rows]


@router.post("/sessions/sign-out", response_model=SignedOutOut)
async def sign_out_device(body: SignOutDeviceIn, user: dict = Depends(get_current_user)):
    """Signs out one other device ({id}), or every other device ({others: true}). This device stays signed in."""
    query = {'user_id': user['id'], 'token_hash': {'$ne': user['_session_hash']}}
    if not body.others:
        if not body.id:
            raise HTTPException(400, 'Choose a device to sign out.')
        query['id'] = body.id
    count = (await db.sessions.delete_many(query)).deleted_count
    if count:
        await audit(user['org_id'], user['id'], 'sessions.signed_out', f'Signed out {count} other device(s)')
    return SignedOutOut(signed_out=count)


@router.get("/me", response_model=MeOut)
async def me(user: dict = Depends(get_current_user)):
    return await me_out(user)


@router.put("/language", response_model=MeOut)
async def set_language(body: LanguageIn, user: dict = Depends(get_current_user)):
    """The language this person uses MAXIMUMOS in. Saved on the user, so it follows them to every device and business."""
    await db.users.update_one({'id': user['id']}, {'$set': {'language': body.language}})
    return await me_out({**user, 'language': body.language})


# ---------- two-step sign-in (Settings → Security). Wrong passwords and codes answer 400: inside the app a 401 means "signed out". ----------

async def _confirm_password(user: dict, password: str) -> None:
    await rate_limit(f'mfa-password:{user["id"]}', 10, 900)
    if not await asyncio.to_thread(verify_password, password, user['password_hash']):
        raise HTTPException(400, "That password isn't right.")


async def _status(user_id: str) -> dict:
    return user_mfa.status(await db.users.find_one({'id': user_id}, {'_id': 0}) or {})


@router.get('/mfa', response_model=MfaStatusOut)
async def mfa_status(user: dict = Depends(get_current_user)):
    return user_mfa.status(user)


@router.post('/mfa/setup', response_model=MfaSetupOut)
async def mfa_setup(body: MfaPasswordIn, user: dict = Depends(get_current_user)):
    """Step 1 of turning it on: the password, then a new secret to scan (kept only once a code confirms it)."""
    if user.get('mfa_enabled'):
        raise HTTPException(409, 'Two-step sign-in is already on.')
    await _confirm_password(user, body.password)
    return await user_mfa.begin_setup(user)


@router.post('/mfa/enable', response_model=MfaCodesOut)
async def mfa_enable(body: MfaConfirmIn, user: dict = Depends(get_current_user)):
    """Step 2: the first code from the app. Turns it on, signs out other devices and returns the recovery codes once."""
    if user.get('mfa_enabled'):
        raise HTTPException(409, 'Two-step sign-in is already on.')
    codes = await user_mfa.confirm_setup(user, body.code)
    others = (await db.sessions.delete_many({'user_id': user['id'], 'token_hash': {'$ne': user['_session_hash']}})).deleted_count
    await audit(user['org_id'], user['id'], 'mfa.enabled', f'Signed out {others} other device(s)' if others else '')
    return {'recovery_codes': codes, 'status': await _status(user['id'])}


@router.post('/mfa/recovery-codes', response_model=MfaCodesOut)
async def mfa_recovery_codes(body: MfaProtectedIn, user: dict = Depends(get_current_user)):
    """New recovery codes (the old ones stop working). Needs the password and a current code."""
    if not user.get('mfa_enabled'):
        raise HTTPException(409, 'Turn on two-step sign-in first.')
    await _confirm_password(user, body.password)
    await user_mfa.check(user, code=body.code, recovery_code=body.recovery_code, wrong=400)
    codes = await user_mfa.new_recovery_codes(user)
    await audit(user['org_id'], user['id'], 'mfa.recovery_codes', 'New recovery codes made; the old ones no longer work')
    return {'recovery_codes': codes, 'status': await _status(user['id'])}


@router.post('/mfa/disable', response_model=MfaStatusOut)
async def mfa_disable(body: MfaProtectedIn, user: dict = Depends(get_current_user)):
    if not user.get('mfa_enabled'):
        return user_mfa.status(user)
    await _confirm_password(user, body.password)
    await user_mfa.check(user, code=body.code, recovery_code=body.recovery_code, wrong=400)
    await user_mfa.turn_off(user['id'])
    await audit(user['org_id'], user['id'], 'mfa.disabled')
    return await _status(user['id'])


# ---------- passkeys (lib/passkeys.py): sign in with a fingerprint, face or screen lock ----------

async def _passkey_added_email(user: dict, passkey: dict) -> None:
    token = await _issue_token(user, "secure")  # None after 3 alerts in an hour: the email still goes, without the button
    html = passkeys.added_email_html(EMAIL_FROM_NAME, user['name'], passkey, passkey['created_at'], _link('/reset-password', token) if token else None)
    try:
        await send_email(to=user['email'], subject=f'A passkey was added to your {EMAIL_FROM_NAME} account', html=html)
    except HTTPException as e:
        logger.warning('Passkey email not sent: %s', e.detail)


@router.get('/passkeys', response_model=list[PasskeyOut])
async def passkey_list(user: dict = Depends(get_current_user)):
    return await passkeys.list_for(user['id'])


@router.post('/passkeys/options', response_model=PasskeyOptionsOut)
async def passkey_options(body: MfaPasswordIn, user: dict = Depends(get_current_user)):
    """Adding a passkey, step 1: the password, then the options for navigator.credentials.create()."""
    await _confirm_password(user, body.password)
    return {'options': await passkeys.registration_options(user)}


@router.post('/passkeys', response_model=PasskeyOut, status_code=201)
async def passkey_add(body: PasskeyCredentialIn, request: Request, background: BackgroundTasks, user: dict = Depends(get_current_user)):
    """Step 2: the browser's answer. Saved, recorded in the activity log, and the person gets an email about it."""
    row = await passkeys.add(user, body.credential, user_agent=request.headers.get('user-agent', ''), ip=_client_ip(request))
    await audit(user['org_id'], user['id'], 'passkey.added', f"{row['name']} · {row['created_ip']}")
    background.add_task(_passkey_added_email, user, row)
    return row


@router.post('/passkeys/remove', response_model=list[PasskeyOut])
async def passkey_remove(body: PasskeyRemoveIn, user: dict = Depends(get_current_user)):
    """Needs the password, like turning off two-step sign-in. Returns the passkeys left."""
    await _confirm_password(user, body.password)
    removed = await passkeys.remove(user['id'], body.id)
    if not removed:
        raise HTTPException(404, 'That passkey was already removed.')
    await audit(user['org_id'], user['id'], 'passkey.removed', removed['name'])
    return await passkeys.list_for(user['id'])


@router.post('/passkeys/login/options', response_model=PasskeyOptionsOut)
async def passkey_login_options(request: Request):
    """A one-time challenge for navigator.credentials.get(). No email is asked for, so nothing reveals who has an account."""
    ip = _client_ip(request)
    await rate_limit(f'passkey-ip:{ip}', 120, 900)
    return {'options': await passkeys.login_options(ip)}


@router.post('/passkeys/login', response_model=MeOut)
async def passkey_login(body: PasskeyCredentialIn, request: Request, response: Response, background: BackgroundTasks):
    """Signing in with a passkey. No 6-digit code afterwards: the passkey already checked both the device and the person."""
    ip = _client_ip(request)
    await rate_limit(f'login-ip:{ip}', 150, 900)
    try:
        user, passkey = await passkeys.sign_in(body.credential)
    except passkeys.PasskeyRefused as exc:
        await audit(exc.user['org_id'], exc.user['id'], 'login.failed', exc.reason)
        raise
    if user.get('disabled'):
        raise HTTPException(403, "This account has been disabled. Contact MAXIMUMOS support.")
    membership = await db.memberships.find_one({'user_id': user['id']}, sort=[('created_at', 1)])
    if not membership:
        raise HTTPException(403, 'No business membership is available. Contact your business owner.')
    user.update(org_id=membership['org_id'], role=membership['role'])
    await _signed_in(request, response, background, user, ip, f"With a passkey ({passkey['name']})")
    return await me_out(user)


@router.get('/csrf', response_model=CsrfOut)
async def csrf(request: Request, response: Response):
    token = request.cookies.get(CSRF_COOKIE, '')
    if not valid_csrf(token):
        token = new_csrf()
        csrf_cookie(response, token)
        if request.cookies.get(SESSION_COOKIE):
            await db.sessions.update_one({'token_hash': digest(request.cookies[SESSION_COOKIE]), 'expires_at': {'$gt': _now()}}, {'$set': {'csrf_hash': digest(token)}})
    return CsrfOut(token=token)


@router.get("/session", response_model=SessionOut)
async def session(request: Request):
    if not request.cookies.get(SESSION_COOKIE):
        return SessionOut()
    try:
        return SessionOut(me=await me_out(await get_current_user(request)))
    except HTTPException:
        return SessionOut()


@router.post("/verify-email", response_model=MessageOut)
async def verify_email(body: TokenIn, request: Request):
    await rate_limit(f'token-ip:{_client_ip(request)}', 100, 900)
    async def consume(session):
        rec = await _consume_token(body.token, 'verify', session)
        user = await db.users.find_one_and_update({'id': rec['user_id']}, {'$set': {'email_verified': True}}, session=session)
        if not user:
            raise HTTPException(400, 'Account no longer exists.')
        await audit(user['org_id'], user['id'], 'email.verified', session=session)
    await transaction(consume)
    return MessageOut(message="Email verified. Thank you!")


@router.post("/resend-verification", response_model=MessageOut)
async def resend_verification(user: dict = Depends(get_current_user)):
    if user.get("email_verified"):
        return MessageOut(message="Your email is already verified.")
    if not await _send_verification(user):
        raise HTTPException(status_code=429, detail="We couldn't send another email right now. Please try again in an hour.")
    return MessageOut(message=f"Verification email sent to {user['email']}.")


@router.post("/forgot-password", response_model=MessageOut)
async def forgot_password(body: ForgotIn, request: Request, background: BackgroundTasks):
    await rate_limit(f'recovery-ip:{_client_ip(request)}', 100, 900)
    generic = MessageOut(message="If an account exists for this email, a reset link is on its way.")
    user = await db.users.find_one({"email": body.email.lower()}, {"_id": 0})
    if not user:
        return generic
    token = await _issue_token(user, "reset")
    if not token:
        return generic
    html = _email_html(
        user["name"],
        f"We received a request to reset the password for your {escape(EMAIL_FROM_NAME)} account.",
        "Choose a new password",
        _link("/reset-password", token),
        f"This link works once and expires in {TOKEN_MINUTES['reset']} minutes. If you did not ask for this, ignore this email — your password stays the same.",
    )
    async def deliver():
        try:
            await send_email(to=user['email'], subject=f'Reset your {EMAIL_FROM_NAME} password', html=html)
            await audit(user['org_id'], user['id'], 'password.reset_requested')
        except HTTPException as e:
            logger.warning('Password reset email not sent: %s', e.detail)
    background.add_task(deliver)
    return generic


@router.post("/reset-password", response_model=MessageOut)
async def reset_password(body: ResetIn, request: Request, response: Response):
    await rate_limit(f'token-ip:{_client_ip(request)}', 100, 900)
    if await pwned.is_leaked(body.password):
        raise HTTPException(400, pwned.MESSAGE)
    hashed = await asyncio.to_thread(hash_password, body.password)
    async def consume(session):
        rec = await _consume_token(body.token, ('reset', 'secure'), session)
        user = await db.users.find_one_and_update({'id': rec['user_id']}, {'$set': {'password_hash': hashed, 'email_verified': True}, '$inc': {'token_version': 1}}, session=session)
        if not user:
            raise HTTPException(400, 'Account no longer exists.')
        await db.sessions.delete_many({'user_id': user['id']}, session=session)
        await db.password_resets.update_many({'user_id': user['id'], 'kind': {'$in': ['reset', 'secure']}}, {'$set': {'used': True}}, session=session)
        await db.login_attempts.delete_many({'email': user['email']}, session=session)
        detail = 'All sessions signed out'
        if rec['kind'] == 'secure':  # "This wasn't me": someone else may have added a passkey too
            removed = await passkeys.remove_all(user['id'], session=session)
            detail += f'; {removed} passkey(s) removed' if removed else ''
        await audit(user['org_id'], user['id'], 'password.reset', detail, session=session)
    await transaction(consume)
    clear_session_cookie(response)
    return MessageOut(message="Password updated. Please log in with your new password.")


@router.get("/my-data", include_in_schema=False)
async def my_data(user: dict = Depends(get_current_user)):
    """What MAXIMUMOS holds about the signed-in person (DPDP Act right of access), as one JSON file."""
    await rate_limit(f'export-personal:{user["id"]}', 5, 3600)
    data = await data_export.personal_export(user)
    await audit(user['org_id'], user['id'], 'data.exported', 'Downloaded their personal data')
    return Response(json.dumps(data, ensure_ascii=False, default=str, indent=1), media_type='application/json; charset=utf-8',
                    headers={'Content-Disposition': f'attachment; filename="maximumos-my-data-{data["created_at"][:10]}.json"'})


@router.get("/activity", response_model=list[AuditEvent])
async def activity(user: dict = Depends(manage_business)):
    return await db.audit_logs.find({"org_id": user["org_id"]}, {"_id": 0, "org_id": 0, "user_id": 0}).sort("at", -1).to_list(25)
