"""Shared helpers for backend tests: register fresh accounts, Mongo token injection."""

import hashlib
import os
import secrets
import time
import uuid

import httpx
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import MongoClient as PyMongoClient

BACKEND_URL = os.environ.get("BACKEND_URL", "http://localhost:8001")
API_URL = f"{BACKEND_URL}/api"
MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.environ.get("DB_NAME", "app")

def test_password(purpose: str = "strong") -> str:
    """Read an optional test credential from the environment or generate an ephemeral one."""
    configured = os.getenv(f"TEST_{purpose.upper()}_PASSWORD") or os.getenv("TEST_STRONG_PASSWORD")
    return configured or f"Tst9-{secrets.token_urlsafe(18)}-Aa"


STRONG_PASSWORD = test_password()

# The session cookie (mx_session) is Secure, so httpx against plain http://localhost:8001
# never resends it on subsequent requests. Cookie-dependent flows must go through the
# https preview ingress instead (per briefing spec_deviations).
HTTPS_API_URL = os.environ.get(
    "PREVIEW_API_URL", "https://maximumos--8sj7dcyq.preview.emergentagent.com/api"
)


def _attach_csrf(client: httpx.Client) -> None:
    """Fetch the mx_csrf cookie and auto-inject it as X-CSRF-Token on every state-changing
    request. The backend's double-submit CSRF middleware requires this on ALL non-GET /api
    calls, even the public register/login/forgot-password endpoints.

    Uses a throwaway client to prime the token so the returned client's httpx state machine
    stays UNOPENED (callers use it as `with https_client() as client:`)."""
    with httpx.Client(base_url=HTTPS_API_URL, timeout=10.0) as primer:
        primer.get("/auth/csrf")
        for cookie in primer.cookies.jar:
            client.cookies.jar.set_cookie(cookie)

    def _add_csrf_header(request: httpx.Request) -> None:
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            token = client.cookies.get("mx_csrf")
            if token:
                request.headers["X-CSRF-Token"] = token

    client.event_hooks["request"].append(_add_csrf_header)


def https_client(timeout: float = 30.0) -> httpx.Client:
    """httpx.Client rooted at the https preview ingress — use for any flow needing cookies.

    Automatically primes and attaches the CSRF double-submit token so POST/PUT/DELETE calls
    against the live backend succeed without every test needing to know about it.
    """
    client = httpx.Client(base_url=HTTPS_API_URL, timeout=timeout)
    _attach_csrf(client)
    return client


def unique_email(slug: str) -> str:
    return f"tscheck-{slug}-{int(time.time() * 1000)}-{uuid.uuid4().hex[:6]}@example.com"


def register_account(client: httpx.Client, slug: str, password: str = STRONG_PASSWORD):
    """Register a fresh business account; returns (email, password, response json)."""
    email = unique_email(slug)
    payload = {
        "business_name": f"TsCheck Biz {slug}",
        "owner_name": f"Tester {slug}",
        "business_type": "services",
        "email": email,
        "password": password,
        "accept_terms": True,
    }
    resp = client.post("/auth/register", json=payload)
    return email, password, resp


def get_mongo_db():
    client = AsyncIOMotorClient(MONGO_URL)
    return client[DB_NAME]


def get_mongo_db_sync():
    """Synchronous pymongo handle — use this for ad-hoc test-fixture mutations (membership/
    session seeding) so we don't fight motor's one-event-loop-per-client rule across
    multiple isolated `asyncio.run()` calls in plain sync test functions."""
    return PyMongoClient(MONGO_URL)[DB_NAME]


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()
