"""Criterion: plans show what's included; every new business gets the 14-day Starter trial with no card;
owner-only billing; when the trial ends without a paid plan the business moves to Free (₹0) and keeps everything;
counter sales go to "Walk-in customer", which is not counted; payment webhooks are signature-verified and CSRF
stays enforced elsewhere.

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
    assert body["trial_plan"] == "starter" and body["trial_days"] == 14 and body["gst_rate_pct"] in (0, 18)  # 0 until PLATFORM_GSTIN is set
    assert [p["trial_days"] for p in body["plans"]] == [0, 14, 0, 0]
    assert [p["price_inr"] for p in body["plans"]] == [0, 299, 599, 1199]
    assert [p["limits"]["customers"] for p in body["plans"]] == [25, 200, 800, None]


def _customer(client, name):
    return client.post("/customers", json={"name": name, "contact_person": "Ravi", "email": f"{uuid.uuid4().hex[:8]}@example.com",
                                           "phone": "9845012345", "state_code": "29", "segment": "retainer"})


def test_trial_starts_at_signup_and_ends_on_free():
    with https_client() as client:
        _, _, resp = register_account(client, "billing-trial")
        org_id = resp.json()["organization"]["id"]
        sub = client.get("/billing/subscription").json()
        assert sub["phase"] == "trial" and sub["plan"] == "starter" and sub["trial_days_left"] == 14 and sub["trial_days_total"] == 14
        assert sub["can_start_trial"] is False and sub["history"][0]["detail"] == "14-day Starter trial at sign-up"
        assert sub["usage"]["customers"] == {"used": 0, "limit": 200}
        assert client.get("/assistant/usage").json()["requests_limit"] == 300
        assert client.post("/billing/trial").status_code == 409
        kept = _customer(client, "Kept Customer")
        assert kept.status_code == 201, kept.text

        db = get_mongo_db_sync()
        db.subscriptions.update_one({"org_id": org_id}, {"$set": {"trial.ends_at": "2020-01-01T00:00:00+00:00"}})
        ended = client.get("/billing/subscription").json()
        assert ended["phase"] == "free" and ended["plan"] == "free" and ended["plan_name"] == "Free" and ended["can_start_trial"] is False
        assert ended["usage"]["customers"] == {"used": 1, "limit": 25}
        assert client.get("/assistant/usage").json()["requests_limit"] == 25
        assert _customer(client, "Free Customer").status_code == 201  # Free keeps working within its limits
        assert {c["name"] for c in client.get("/customers").json()} == {"Kept Customer", "Free Customer"}


def test_walk_in_customer_is_not_counted():
    with https_client() as client:
        register_account(client, "billing-walkin")
        invoice = client.post("/finance/invoices", json={"customer_id": "walk-in", "issue_date": "2026-11-16", "due_date": "2026-11-16",
                                                         "lines": [{"description": "Counter sale", "qty": 1, "rate_paise": 25000, "gst_rate": 0}]})
        assert invoice.status_code == 201, invoice.text
        assert invoice.json()["customer_name"] == "Walk-in customer" and invoice.json()["customer_id"] == "walk-in"
        assert client.get("/customers").json() == []
        assert client.get("/billing/subscription").json()["usage"]["customers"]["used"] == 0
        assert client.patch(f"/finance/invoices/{invoice.json()['id']}/status", json={"status": "sent"}).status_code == 200
        assert all(item["customer_id"] != "walk-in" for item in client.get("/finance/reminders").json()["items"])  # nobody to remind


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
