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


def csrf_cookie(response: Response, token: str):
    response.set_cookie(CSRF_COOKIE, token, max_age=SESSION_DAYS * 86400, secure=True, samesite='lax', path='/')


async def set_session_cookie(response: Response, user: dict, *, session=None):
    token, csrf = secrets.token_urlsafe(48), new_csrf()
    await db.sessions.insert_one({
        'token_hash': digest(token), 'user_id': user['id'], 'org_id': user['org_id'],
        'token_version': user.get('token_version', 0), 'csrf_hash': digest(csrf),
        'created_at': now(), 'expires_at': now() + timedelta(days=SESSION_DAYS),
    }, session=session)
    response.set_cookie(SESSION_COOKIE, token, max_age=SESSION_DAYS * 86400, httponly=True, secure=True, samesite='lax', path='/')
    csrf_cookie(response, csrf)


def clear_session_cookie(response: Response):
    response.delete_cookie(SESSION_COOKIE, path='/', secure=True, httponly=True, samesite='lax')
    response.delete_cookie(CSRF_COOKIE, path='/', secure=True, samesite='lax')


async def rate_limit(key: str, limit: int, seconds: int):
    bucket = int(now().timestamp()) // seconds
    row = await db.rate_limits.find_one_and_update(
        {'_id': digest(f'{key}:{bucket}')},
        {'$inc': {'count': 1}, '$setOnInsert': {'expires_at': now() + timedelta(seconds=seconds * 2)}},
        upsert=True, return_document=ReturnDocument.AFTER,
    )
    if row['count'] > limit:
        raise HTTPException(429, 'Too many attempts. Please try again later.', headers={'Retry-After': str(seconds)})


async def get_current_user(request: Request) -> dict:
    token = request.cookies.get(SESSION_COOKIE, '')
    row = await db.sessions.find_one({'token_hash': digest(token), 'expires_at': {'$gt': now()}}) if token else None
    user = await db.users.find_one({'id': row['user_id']}, {'_id': 0}) if row else None
    if not user or row['token_version'] != user.get('token_version', 0):
        raise HTTPException(401, 'Your session has expired. Please log in again.')
    member = await db.memberships.find_one({'org_id': row['org_id'], 'user_id': user['id']})
    if not member:
        raise HTTPException(401, 'Your business access has changed. Please log in again.')
    if request.method not in ('GET', 'HEAD', 'OPTIONS'):
        if not hmac.compare_digest(row['csrf_hash'], digest(request.headers.get('X-CSRF-Token', ''))):
            raise HTTPException(403, 'Security token expired. Refresh the page and try again.')
        await rate_limit(f'user:{user["id"]}', 300, 60)
    return {**user, 'org_id': member['org_id'], 'role': member['role'], '_session_hash': row['token_hash']}