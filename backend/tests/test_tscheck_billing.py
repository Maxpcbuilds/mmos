"""Criterion: plans show what's included; a one-click 14-day Starter trial; owner-only billing;
expiry falls back to Free; payment webhooks are signature-verified and CSRF stays enforced elsewhere.

Works whether or not Razorpay keys are configured on the server (no real charges are attempted).
"""

import hashlib
import uuid

import httpx

from .helpers import HTTPS_API_URL, get_mongo_db_sync, https_client, register_account, unique_email, STRONG_PASSWORD


def test_plan_catalog_is_public_and_complete():
    with httpx.Client(base_url=HTTPS_API_URL, timeout=30) as anon:
        resp = anon.get("/billing/plans")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert [p["key"] for p in body["plans"]] == ["free", "starter", "professional", "business"]
    starter = body["plans"][1]
    assert starter["trial_days"] == 14 and starter["price_with_gst_paise"] == 35282 and starter["included"]
    assert body["trial_plan"] == "starter" and body["gst_rate_pct"] == 18


def test_owner_starts_trial_once_and_ai_allowance_follows():
    with https_client() as client:
        _, _, resp = register_account(client, "billing-trial")
        org_id = resp.json()["organization"]["id"]
        before = client.get("/billing/subscription").json()
        assert before["phase"] == "free" and before["can_start_trial"] is True
        started = client.post("/billing/trial")
        assert started.status_code == 201, started.text
        assert started.json()["phase"] == "trial" and started.json()["plan"] == "starter" and started.json()["trial_days_left"] == 14
        assert client.get("/assistant/usage").json()["requests_limit"] == 300
        assert client.post("/billing/trial").status_code == 409

        db = get_mongo_db_sync()
        db.subscriptions.update_one({"org_id": org_id}, {"$set": {"trial.ends_at": "2020-01-01T00:00:00+00:00"}})
        ended = client.get("/billing/subscription").json()
        assert ended["phase"] == "free" and ended["plan"] == "free" and ended["can_start_trial"] is False
        assert client.get("/assistant/usage").json()["requests_limit"] == 25


def test_trial_from_signup_and_owner_only():
    with https_client() as client:
        resp = client.post("/auth/register", json={"business_name": "TsCheck Trial Signup", "owner_name": "Trial Owner", "business_type": "services",
                                                   "email": unique_email("billing-signup"), "password": STRONG_PASSWORD, "plan": "starter", "accept_terms": True})
        assert resp.status_code == 201, resp.text
        org_id = resp.json()["organization"]["id"]
        assert client.get("/billing/subscription").json()["phase"] == "trial"

        with https_client() as staff:
            register_account(staff, "billing-staff")
            db = get_mongo_db_sync()
            token_hash = hashlib.sha256(staff.cookies["mx_session"].encode()).hexdigest()
            user_id = db.sessions.find_one({"token_hash": token_hash})["user_id"]
            db.memberships.update_one({"org_id": org_id, "user_id": user_id}, {"$set": {"role": "admin"}, "$setOnInsert": {"id": str(uuid.uuid4())}}, upsert=True)
            db.sessions.update_one({"token_hash": token_hash}, {"$set": {"org_id": org_id}})
            sub = staff.get("/billing/subscription").json()
            assert sub["phase"] == "trial" and sub["can_manage"] is False and sub["history"] == []
            for path in ("/billing/trial", "/billing/cancel"):
                assert staff.post(path).status_code == 403
            assert staff.post("/billing/checkout", json={"plan": "starter"}).status_code == 403


def test_webhook_requires_signature_and_csrf_stays_on_elsewhere():
    with httpx.Client(base_url=HTTPS_API_URL, timeout=30) as anon:
        hook = anon.post("/billing/webhooks/razorpay", content=b'{"event":"subscription.charged"}', headers={"content-type": "application/json"})
        assert hook.status_code in (400, 503), hook.text  # 503 when payments aren't configured, else bad signature
        assert anon.post("/billing/webhooks/razorpay/", content=b"{}").status_code == 403  # not exempt: exact path only
        assert anon.post("/billing/trial").status_code == 403


def test_checkout_reports_unconfigured_payments_cleanly():
    with https_client() as client:
        register_account(client, "billing-checkout")
        gateway = client.get("/billing/subscription").json()["gateway"]
        resp = client.post("/billing/checkout", json={"plan": "starter"})
        if not gateway["configured"]:
            assert resp.status_code == 503 and "set up" in resp.json()["detail"]
        else:
            assert resp.status_code in (200, 503), resp.text
