"""Shared helpers for backend tests: register fresh accounts, Mongo token injection."""

import hashlib
import os
import time
import uuid

import httpx
from motor.motor_asyncio import AsyncIOMotorClient

BACKEND_URL = os.environ.get("BACKEND_URL", "http://localhost:8001")
API_URL = f"{BACKEND_URL}/api"
MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.environ.get("DB_NAME", "app")

STRONG_PASSWORD = "Passw0rdX9"

# The session cookie (mx_session) is Secure, so httpx against plain http://localhost:8001
# never resends it on subsequent requests. Cookie-dependent flows must go through the
# https preview ingress instead (per briefing spec_deviations).
HTTPS_API_URL = os.environ.get(
    "PREVIEW_API_URL", "https://maximumos--8sj7dcyq.preview.emergentagent.com/api"
)


def https_client(timeout: float = 30.0) -> httpx.Client:
    """httpx.Client rooted at the https preview ingress — use for any flow needing cookies."""
    return httpx.Client(base_url=HTTPS_API_URL, timeout=timeout)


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
        "confirm_password": password,
        "terms": True,
    }
    resp = client.post("/auth/register", json=payload)
    return email, password, resp


def get_mongo_db():
    client = AsyncIOMotorClient(MONGO_URL)
    return client[DB_NAME]


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()
