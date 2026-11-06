import asyncio
import hashlib
import logging
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from html import escape

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from lib.audit import audit
from lib.dates import today_iso
from lib.db import db
from lib.email import EMAIL_FROM_NAME, send_email
from lib.security import SESSION_COOKIE, clear_session_cookie, get_current_user, hash_password, set_session_cookie, verify_password
from models.auth import (
    AuditEvent, ForgotIn, LoginIn, MeOut, MessageOut, Organization, RegisterIn, ResetIn, SessionOut, TokenIn, UserOut,
)

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)

MAX_FAILED_LOGINS = 5
LOCK_MINUTES = 15
TOKEN_MINUTES = {"reset": 30, "verify": 24 * 60}
MAX_EMAILS_PER_HOUR = 3
_background: set[asyncio.Task] = set()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def fy_label(today: datetime) -> str:
    start = today.year if today.month >= 4 else today.year - 1
    return f"FY {start}-{str(start + 1)[-2:]}"


def org_out(org: dict) -> Organization:
    today = datetime.fromisoformat(today_iso("Asia/Kolkata"))
    return Organization(**{k: v for k, v in org.items() if k in Organization.model_fields}, fy_label=fy_label(today))


async def me_out(user: dict) -> MeOut:
    org = await db.organizations.find_one({"id": user["org_id"]}, {"_id": 0})
    if not org:
        raise HTTPException(status_code=401, detail="Please log in")
    return MeOut(user=UserOut(**{k: user[k] for k in UserOut.model_fields if k in user}), organization=org_out(org), today=today_iso("Asia/Kolkata"))


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def _issue_token(user: dict, kind: str) -> str | None:
    """Create a single-use emailed token; returns None when the hourly email limit is hit."""
    recent = await db.password_resets.count_documents({"user_id": user["id"], "kind": kind, "created_at": {"$gte": _now() - timedelta(hours=1)}})
    if recent >= MAX_EMAILS_PER_HOUR:
        return None
    token = secrets.token_urlsafe(32)
    await db.password_resets.insert_one({
        "token_hash": _hash(token), "user_id": user["id"], "kind": kind, "used": False,
        "created_at": _now(), "expires_at": _now() + timedelta(minutes=TOKEN_MINUTES[kind]),
    })
    return token


async def _consume_token(token: str, kind: str) -> dict:
    rec = await db.password_resets.find_one_and_update(
        {"token_hash": _hash(token), "kind": kind, "used": False, "expires_at": {"$gt": _now()}},
        {"$set": {"used": True}},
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
    return f"{os.environ['APP_URL'].rstrip('/')}{path}?token={token}"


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
        return False


@router.post("/register", response_model=MeOut, status_code=201)
async def register(body: RegisterIn, response: Response):
    email = body.email.lower()
    if await db.users.find_one({"email": email}, {"_id": 1}):
        raise HTTPException(status_code=409, detail="An account with this email already exists. Try logging in.")
    now = _now().isoformat()
    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    org = {
        "id": org_id, "name": body.business_name.strip(), "legal_name": "", "gstin": body.gstin,
        "pan": body.gstin[2:12] if body.gstin else "", "state_code": body.gstin[:2] if body.gstin else "",
        "city": "", "address": "", "business_type": body.business_type, "plan": body.plan,
        "owner_user_id": user_id, "created_at": now,
    }
    user = {
        "id": user_id, "org_id": org_id, "name": body.owner_name.strip(), "email": email, "role": "owner",
        "email_verified": False, "password_hash": hash_password(body.password), "token_version": 0, "created_at": now,
    }
    try:
        await db.users.insert_one(dict(user))
    except Exception:  # unique-index race
        raise HTTPException(status_code=409, detail="An account with this email already exists. Try logging in.")
    await db.organizations.insert_one(dict(org))
    await audit(org_id, user_id, "account.created", f"Business '{org['name']}' created")
    task = asyncio.create_task(_send_verification(user))  # don't make sign-up wait on email delivery
    _background.add(task)
    task.add_done_callback(_background.discard)
    set_session_cookie(response, user)
    return await me_out(user)


@router.post("/login", response_model=MeOut)
async def login(body: LoginIn, response: Response):
    email = body.email.lower()
    since = _now() - timedelta(minutes=LOCK_MINUTES)
    failures = await db.login_attempts.count_documents({"email": email, "at": {"$gte": since}})
    if failures >= MAX_FAILED_LOGINS:
        raise HTTPException(status_code=429, detail=f"Too many attempts. Please wait {LOCK_MINUTES} minutes or reset your password.")
    user = await db.users.find_one({"email": email}, {"_id": 0})
    if not user or not verify_password(body.password, user["password_hash"]):
        await db.login_attempts.insert_one({"email": email, "at": _now()})
        if user:
            await audit(user["org_id"], user["id"], "login.failed", "Wrong password")
        raise HTTPException(status_code=401, detail="Email or password is incorrect")
    await db.login_attempts.delete_many({"email": email})
    await audit(user["org_id"], user["id"], "login.success")
    set_session_cookie(response, user)
    return await me_out(user)


@router.post("/logout", response_model=MessageOut)
async def logout(request: Request, response: Response):
    if request.cookies.get(SESSION_COOKIE):
        try:
            user = await get_current_user(request)
            await audit(user["org_id"], user["id"], "logout")
        except HTTPException:
            pass
    clear_session_cookie(response)
    return MessageOut(message="Signed out")


@router.get("/me", response_model=MeOut)
async def me(user: dict = Depends(get_current_user)):
    return await me_out(user)


@router.get("/session", response_model=SessionOut)
async def session(request: Request):
    if not request.cookies.get(SESSION_COOKIE):
        return SessionOut()
    try:
        return SessionOut(me=await me_out(await get_current_user(request)))
    except HTTPException:
        return SessionOut()


@router.post("/verify-email", response_model=MessageOut)
async def verify_email(body: TokenIn):
    rec = await _consume_token(body.token, "verify")
    user = await db.users.find_one_and_update({"id": rec["user_id"]}, {"$set": {"email_verified": True}})
    if user:
        await audit(user["org_id"], user["id"], "email.verified")
    return MessageOut(message="Email verified. Thank you!")


@router.post("/resend-verification", response_model=MessageOut)
async def resend_verification(user: dict = Depends(get_current_user)):
    if user.get("email_verified"):
        return MessageOut(message="Your email is already verified.")
    if not await _send_verification(user):
        raise HTTPException(status_code=429, detail="We couldn't send another email right now. Please try again in an hour.")
    return MessageOut(message=f"Verification email sent to {user['email']}.")


@router.post("/forgot-password", response_model=MessageOut)
async def forgot_password(body: ForgotIn):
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
    try:
        await send_email(to=user["email"], subject=f"Reset your {EMAIL_FROM_NAME} password", html=html)
        await audit(user["org_id"], user["id"], "password.reset_requested")
    except HTTPException as e:
        logger.warning("Password reset email not sent: %s", e.detail)
    return generic


@router.post("/reset-password", response_model=MessageOut)
async def reset_password(body: ResetIn):
    rec = await _consume_token(body.token, "reset")
    user = await db.users.find_one_and_update(
        {"id": rec["user_id"]},
        {"$set": {"password_hash": hash_password(body.password), "email_verified": True}, "$inc": {"token_version": 1}},
    )
    if user:
        await db.login_attempts.delete_many({"email": user["email"]})
        await audit(user["org_id"], user["id"], "password.reset", "All sessions signed out")
    return MessageOut(message="Password updated. Please log in with your new password.")


@router.get("/activity", response_model=list[AuditEvent])
async def activity(user: dict = Depends(get_current_user)):
    return await db.audit_logs.find({"org_id": user["org_id"]}, {"_id": 0, "org_id": 0, "user_id": 0}).sort("at", -1).to_list(25)
