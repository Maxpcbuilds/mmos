"""Criterion: Registration creates a real secure account and business foundation."""

import pytest

from .helpers import get_mongo_db, register_account, STRONG_PASSWORD, unique_email, https_client


def test_register_creates_account_and_sets_cookie():
    with https_client() as client:
        email, password, resp = register_account(client, "reg-happy")
        assert resp.status_code == 201, resp.text
        body = resp.json()
        assert body["user"]["email"] == email
        assert body["organization"]["name"] == "TsCheck Biz reg-happy"
        assert "password_hash" not in body["user"]
        assert "session" not in str(body).lower() or "token" not in str(body["user"]).lower()
        assert "mx_session" in resp.cookies
        assert "mx_csrf" in resp.cookies

        me = client.get("/auth/me")
        assert me.status_code == 200
        assert me.json()["user"]["email"] == email


@pytest.mark.asyncio
async def test_register_creates_exactly_one_of_each_related_record():
    with https_client() as client:
        email, password, resp = register_account(client, "reg-atomic")
        assert resp.status_code == 201, resp.text
        org_id = resp.json()["organization"]["id"]
        user_id = resp.json()["user"]["id"]

    db = get_mongo_db()
    assert await db.users.count_documents({"id": user_id}) == 1
    assert await db.organizations.count_documents({"id": org_id}) == 1
    assert await db.memberships.count_documents({"org_id": org_id, "user_id": user_id, "role": "owner"}) == 1
    sub = await db.subscriptions.find_one({"org_id": org_id})
    assert sub is not None and sub["status"] == "trialing" and sub["trial"]["plan"] == "starter"  # the 14-day trial starts at sign-up


def test_register_duplicate_email_rejected():
    with https_client() as client:
        email, password, resp = register_account(client, "reg-dup")
        assert resp.status_code == 201

        dup_resp = client.post(
            "/auth/register",
            json={
                "business_name": "Another Biz",
                "owner_name": "Another Owner",
                "business_type": "services",
                "email": email,
                "password": STRONG_PASSWORD,
                "accept_terms": True,
            },
        )
        assert dup_resp.status_code in (400, 409), dup_resp.text
        assert "already exists" in dup_resp.text.lower()


def test_register_weak_password_rejected():
    with https_client() as client:
        email = unique_email("reg-weak")
        resp = client.post(
            "/auth/register",
            json={
                "business_name": "Weak Pw Biz",
                "owner_name": "Weak Owner",
                "business_type": "services",
                "email": email,
                "password": "weak",
                "accept_terms": True,
            },
        )
        assert resp.status_code == 422, resp.text


def test_register_requires_accepting_terms():
    with https_client() as client:
        resp = client.post(
            "/auth/register",
            json={
                "business_name": "No Consent Biz",
                "owner_name": "No Consent",
                "business_type": "services",
                "email": unique_email("reg-consent"),
                "password": STRONG_PASSWORD,
            },
        )
        assert resp.status_code == 422, resp.text
        assert "terms of service" in resp.text.lower()
