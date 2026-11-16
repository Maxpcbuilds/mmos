"""Criterion: plans show what's included; a one-click no-card trial (14 days of Starter, or during the launch offer
a month of Starter or Professional, never Business); owner-only billing;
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
    assert starter["price_with_gst_paise"] == 29900 * (100 + body["gst_rate_pct"]) // 100 and starter["included"]
    assert body["trial_plan"] == "starter" and body["gst_rate_pct"] in (0, 18)  # 0 until PLATFORM_GSTIN is set
    offer = body["launch_offer"]
    assert body["trial_plans"] == (["starter", "professional"] if offer else ["starter"]) and body["trial_days"] == (30 if offer else 14)
    assert [p["trial_days"] for p in body["plans"]] == [0, body["trial_days"], body["trial_days"] if offer else 0, 0]  # never Business
    assert body["trial_ai_requests"] == 300


def test_owner_starts_trial_once_and_ai_allowance_follows():
    with https_client() as client:
        _, _, resp = register_account(client, "billing-trial")
        org_id = resp.json()["organization"]["id"]
        days = client.get("/billing/plans").json()["trial_days"]
        before = client.get("/billing/subscription").json()
        assert before["phase"] == "free" and before["can_start_trial"] is True
        started = client.post("/billing/trial")
        assert started.status_code == 201, started.text
        assert started.json()["phase"] == "trial" and started.json()["plan"] == "starter" and started.json()["trial_days_left"] == days
        assert started.json()["trial_days_total"] == days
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


def test_launch_offer_month_of_professional_never_business():
    with https_client() as client:
        offer = client.get("/billing/plans").json()["launch_offer"]
        register_account(client, "billing-offer")
        refused = client.post("/billing/trial", json={"plan": "business"})
        assert refused.status_code == 409 and "Business has no free trial" in refused.json()["detail"]
        started = client.post("/billing/trial", json={"plan": "professional"})
        if not offer:  # outside the offer only Starter has a trial
            assert started.status_code == 409
            return
        assert started.status_code == 201, started.text
        sub = started.json()
        assert sub["phase"] == "trial" and sub["plan"] == "professional" and sub["trial_days_left"] == 30 and sub["features"]["analytics"] is True
        assert sub["limits"]["ai_requests_per_month"] == 300 and sub["usage"]["ai_requests_per_month"]["limit"] == 300  # capped during the free month
        assert client.get("/assistant/usage").json()["requests_limit"] == 300
        assert sub["history"][0]["detail"] == "30-day Professional trial (launch offer)"

    with https_client() as client:  # the same offer straight from the pricing page's sign-up
        resp = client.post("/auth/register", json={"business_name": "TsCheck Offer Signup", "owner_name": "Offer Owner", "business_type": "services",
                                                   "email": unique_email("billing-offer-signup"), "password": STRONG_PASSWORD, "plan": "professional", "accept_terms": True})
        assert resp.status_code == 201, resp.text
        sub = client.get("/billing/subscription").json()
        assert sub["phase"] == "trial" and sub["plan"] == "professional" and sub["trial_days_left"] == 30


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
