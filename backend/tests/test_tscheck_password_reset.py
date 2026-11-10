"""Criterion: Password reset & email verification flows (backend)."""

import uuid
from datetime import datetime, timedelta, timezone

import pytest

from .helpers import register_account, sha256_hex, get_mongo_db, https_client, test_password


def test_forgot_password_generic_response():
    with https_client() as client:
        resp = client.post("/auth/forgot-password", json={"email": "no-such-user-tscheck@example.com"})
        assert resp.status_code == 200
        assert "if" in resp.text.lower() or "email" in resp.text.lower()


def test_reset_password_bogus_token_rejected():
    with https_client() as client:
        resp = client.post("/auth/reset-password", json={"token": "bogus-token-xyz-0000000000", "password": "NewPassw0rd1"})
        assert resp.status_code in (400, 404), resp.text
        assert "invalid" in resp.text.lower() or "expired" in resp.text.lower()


def test_verify_email_bogus_token_rejected():
    with https_client() as client:
        resp = client.post("/auth/verify-email", json={"token": "bogus-token-xyz-0000000000"})
        assert resp.status_code in (400, 404), resp.text


@pytest.mark.asyncio
async def test_reset_password_valid_token_single_use():
    with https_client() as client:
        email, old_password, resp = register_account(client, "reset-valid")
        assert resp.status_code == 201
        user_id = resp.json()["user"]["id"]

    db = get_mongo_db()
    token = uuid.uuid4().hex
    now = datetime.now(timezone.utc)
    await db.password_resets.insert_one(
        {
            "token_hash": sha256_hex(token),
            "user_id": user_id,
            "kind": "reset",
            "used": False,
            "created_at": now,
            "expires_at": now + timedelta(minutes=30),
        }
    )

    with https_client() as client:
        new_password = test_password("reset_new")
        first_use = client.post("/auth/reset-password", json={"token": token, "password": new_password})
        assert first_use.status_code == 200, first_use.text

        # Reset revokes the session (and its csrf double-submit cookie) as designed; refresh it
        # before the single-use-token replay check below (that rejection is a 400, not a 403).
        client.get("/auth/csrf")
        second_use = client.post("/auth/reset-password", json={"token": token, "password": test_password("reset_replay")})
        assert second_use.status_code == 400, second_use.text

        with https_client() as anon:
            old_login = anon.post("/auth/login", json={"email": email, "password": old_password})
            assert old_login.status_code == 401

        with https_client() as anon2:
            new_login = anon2.post("/auth/login", json={"email": email, "password": new_password})
            assert new_login.status_code == 200, new_login.text
