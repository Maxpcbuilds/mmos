"""Criterion (Get paid): every sent invoice has a public payment page (UPI / bank details, no login);
a customer's "I've paid" only alerts the business and a finance member confirms it; owners choose
reminder dates; payment settings follow roles; online payments are refused cleanly until switched on.
"""

import hashlib
import uuid
from datetime import date, timedelta

import httpx

from .helpers import HTTPS_API_URL, get_mongo_db_sync, https_client, register_account


def _join(member: httpx.Client, org_id: str, role: str) -> None:
    db = get_mongo_db_sync()
    token_hash = hashlib.sha256(member.cookies["mx_session"].encode()).hexdigest()
    user_id = db.sessions.find_one({"token_hash": token_hash})["user_id"]
    db.memberships.update_one({"org_id": org_id, "user_id": user_id}, {"$set": {"role": role}, "$setOnInsert": {"id": str(uuid.uuid4())}}, upsert=True)
    db.sessions.update_one({"token_hash": token_hash}, {"$set": {"org_id": org_id}})


def _sent_invoice(client: httpx.Client, rate_paise: int = 1_000_000, reminder_dates=None) -> dict:
    customer = client.post("/customers", json={"name": "Kaveri Organics", "contact_person": "Lakshmi Iyer", "email": f"{uuid.uuid4().hex[:8]}@example.com",
                                               "phone": "9845012345", "state_code": "29", "segment": "retainer"}).json()
    today = date.today()
    body = {"customer_id": customer["id"], "issue_date": (today - timedelta(days=5)).isoformat(), "due_date": (today + timedelta(days=10)).isoformat(),
            "lines": [{"description": "Retainer", "sac": "998361", "qty": 1, "rate_paise": rate_paise, "gst_rate": 18}]}
    if reminder_dates is not None:
        body["reminder_dates"] = reminder_dates
    invoice = client.post("/finance/invoices", json=body)
    assert invoice.status_code == 201, invoice.text
    assert invoice.json()["pay_url"] is None  # drafts have no payment page
    sent = client.patch(f"/finance/invoices/{invoice.json()['id']}/status", json={"status": "sent"})
    assert sent.status_code == 200, sent.text
    return sent.json()


def test_payment_page_upi_and_claim_flow():
    with https_client() as owner, https_client() as staff:
        _, _, resp = register_account(owner, "getpaid-owner")
        org_id = resp.json()["organization"]["id"]
        register_account(staff, "getpaid-staff")
        _join(staff, org_id, "staff")
        invoice = _sent_invoice(owner)
        token = invoice["pay_url"].rsplit("/", 1)[1]
        assert len(token) >= 24

        with httpx.Client(base_url=HTTPS_API_URL, timeout=30) as anon:
            page = anon.get(f"/pay/{token}").json()
            assert page["invoice"]["balance_paise"] == invoice["total_paise"] and page["how_to_pay_missing"] is True
            assert anon.get(f"/pay/{'x' * 24}").status_code == 404

        assert staff.get("/payments/settings").status_code == 403
        assert owner.put("/payments/settings", json={"upi_id": "nope"}).status_code == 422
        saved = owner.put("/payments/settings", json={"upi_id": "TsCheck@OKHDFCbank", "payee_name": "TsCheck Biz"})
        assert saved.status_code == 200 and saved.json()["upi_id"] == "tscheck@okhdfcbank"

        with httpx.Client(base_url=HTTPS_API_URL, timeout=30) as anon:
            page = anon.get(f"/pay/{token}").json()
            assert page["upi"]["vpa"] == "tscheck@okhdfcbank" and page["upi"]["link"].startswith("upi://pay?")
            assert "@example.com" not in str(page)  # customer contact details never appear on the public page
        with https_client() as visitor:  # signed out, with the CSRF token a browser would have
            claim = visitor.post(f"/pay/{token}/claim", json={"method": "upi", "amount_paise": 500_000, "paid_on": date.today().isoformat(), "reference": "UTR1"})
            assert claim.status_code == 201, claim.text
            assert visitor.post(f"/pay/{token}/claim", json={"method": "upi", "amount_paise": invoice["total_paise"] + 1, "paid_on": date.today().isoformat()}).status_code == 400

        unchanged = next(i for i in owner.get("/finance/invoices").json() if i["id"] == invoice["id"])
        assert unchanged["paid_paise"] == 0  # a claim alone never changes the books
        claims = owner.get("/finance/payment-claims").json()
        assert claims[0]["status"] == "pending" and claims[0]["reference"] == "UTR1"
        assert staff.get("/finance/payment-claims").status_code == 403
        confirmed = owner.post(f"/finance/payment-claims/{claims[0]['id']}/confirm", json={})
        assert confirmed.status_code == 200 and confirmed.json()["paid_paise"] == 500_000 and confirmed.json()["payments"][-1]["source"] == "claim"
        assert owner.post(f"/finance/payment-claims/{claims[0]['id']}/confirm", json={}).status_code == 409


def test_owner_reminder_dates():
    with https_client() as owner:
        register_account(owner, "getpaid-dates")
        today = date.today()
        invoice = _sent_invoice(owner, reminder_dates=[(today + timedelta(days=3)).isoformat()])
        assert invoice["reminder_dates"] == [(today + timedelta(days=3)).isoformat()]
        updated = owner.patch(f"/finance/invoices/{invoice['id']}/reminder-dates", json={"dates": [(today + timedelta(days=9)).isoformat(), (today + timedelta(days=2)).isoformat()]})
        assert updated.status_code == 200 and updated.json()["reminder_dates"] == [(today + timedelta(days=2)).isoformat(), (today + timedelta(days=9)).isoformat()]
        assert owner.patch(f"/finance/invoices/{invoice['id']}/reminder-dates", json={"dates": [(today - timedelta(days=2)).isoformat()]}).status_code == 422
        draft = owner.post(f"/finance/invoices/{invoice['id']}/reminder-draft", json={"tone": "friendly"}).json()
        assert invoice["pay_url"] in draft["text"]  # the WhatsApp / email copy carries the payment link


def test_online_payments_refused_cleanly_until_available():
    with https_client() as owner:
        register_account(owner, "getpaid-online")
        settings = owner.get("/payments/settings").json()
        assert settings["online"]["status"] == "not_started" and settings["can_manage_online"] is True
        signup = {"legal_business_name": "TsCheck Biz", "business_type": "proprietorship", "pan": "ABCDE1234F", "contact_name": "Tester", "email": "owner@example.com",
                  "phone": "9845012345", "street": "12 MG Road", "city": "Bengaluru", "state_code": "29", "postal_code": "560001",
                  "account_number": "123456789012", "ifsc": "HDFC0001234", "beneficiary_name": "TsCheck Biz", "accept_terms": True}
        resp = owner.post("/payments/online", json=signup)
        # 503 while Razorpay Route isn't switched on for MAXIMUMOS; once it is, the Starter trial may sign up.
        assert resp.status_code in (503, 201), resp.text
        invoice = _sent_invoice(owner)
        token = invoice["pay_url"].rsplit("/", 1)[1]
        with https_client() as visitor:
            assert visitor.post(f"/pay/{token}/order").status_code == 409
            assert visitor.get(f"/pay/{token}").json()["online"] is False
