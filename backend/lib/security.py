"""Password hashing, session tokens and the current-user dependency.

Sessions are a signed JWT in an httpOnly cookie. Every request re-reads the user from
Mongo, so the org_id used for data isolation always comes from the database — never
from anything the browser sends.
"""

import os
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import HTTPException, Request, Response
from passlib.context import CryptContext

from lib.db import db

JWT_SECRET = os.environ["JWT_SECRET"]
JWT_ALG = "HS256"
SESSION_COOKIE = "mx_session"
SESSION_DAYS = 7

_pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")


def hash_password(password: str) -> str:
    return _pwd.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        return _pwd.verify(password, hashed)
    except ValueError:
        return False


def set_session_cookie(response: Response, user: dict) -> None:
    exp = datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)
    token = jwt.encode({"sub": user["id"], "ver": user.get("token_version", 0), "exp": exp}, JWT_SECRET, algorithm=JWT_ALG)
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_DAYS * 86400,
        httponly=True,
        secure=True,
        samesite="lax",
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/", secure=True, httponly=True, samesite="lax")


async def get_current_user(request: Request) -> dict:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(status_code=401, detail="Please log in")
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Your session has expired. Please log in again.")
    user = await db.users.find_one({"id": payload.get("sub")}, {"_id": 0})
    if not user or user.get("token_version", 0) != payload.get("ver"):
        raise HTTPException(status_code=401, detail="Your session has expired. Please log in again.")
    return user
