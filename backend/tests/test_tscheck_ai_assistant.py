"""Criterion: Phase 5 AI gateway — limit enforcement, role gating and no cross-tenant leaks.

These tests never spend Gemini credits: they read the deterministic context endpoint and
exhaust the monthly allowance through Mongo before calling chat, so the gateway must refuse
before any provider call. They work whether or not GEMINI_API_KEY is set on the server.
"""

import hashlib
import uuid
from datetime import date, timedelta

from .helpers import get_mongo_db_sync, https_client, register_account

TODAY = date.today()


def _customer(client, name, phone, email):
    resp = client.post("/customers", json={"name": name, "contact_person": "Leak Check Person", "phone": phone, "email": email, "state_code": "29", "segment": "retainer"})
    assert resp.status_code == 201, resp.text
    return resp.json()


def _sent_overdue_invoice(client, customer_id):
    invoice = client.post("/finance/invoices", json={
        "customer_id": customer_id, "issue_date": (TODAY - timedelta(days=40)).isoformat(), "due_date": (TODAY - timedelta(days=10)).isoformat(),
        "lines": [{"description": "tscheck ai line", "sac": "998361", "qty": 1, "rate_paise": 250000, "gst_rate": 18}],
    })
    assert invoice.status_code == 201, invoice.text
    assert client.patch(f"/finance/invoices/{invoice.json()['id']}/status", json={"status": "sent"}).status_code == 200
    return invoice.json()


def _join(client, org_id: str, role: str) -> None:
    db = get_mongo_db_sync()
    token_hash = hashlib.sha256(client.cookies["mx_session"].encode()).hexdigest()
    user_id = db.sessions.find_one({"token_hash": token_hash})["user_id"]
    db.memberships.update_one({"org_id": org_id, "user_id": user_id}, {"$set": {"role": role}, "$setOnInsert": {"id": str(uuid.uuid4())}}, upsert=True)
    db.sessions.update_one({"token_hash": token_hash}, {"$set": {"org_id": org_id}})


def test_usage_reports_trial_allowance():
    with https_client() as client:
        register_account(client, "ai-usage")
        usage = client.get("/assistant/usage")
        assert usage.status_code == 200, usage.text
        body = usage.json()
        assert body["plan"] == "starter" and body["requests_limit"] == 300 and body["requests_used"] == 0  # the Starter trial
        assert body["provider"] == "gemini"
        assert body["resets_on"][:7] > body["period"]
        assert client.get("/assistant/messages").json() == []


def test_context_is_tenant_scoped_and_minimised():
    marker = f"tscheck-ai-{uuid.uuid4().hex[:8]}"
    with https_client() as owner_a:
        register_account(owner_a, "ai-leak-a")
        customer = _customer(owner_a, f"{marker} Kart", "9123456789", "leak.secret@example.com")
        invoice = _sent_overdue_invoice(owner_a, customer["id"])
        context = owner_a.get("/assistant/context?agent=finance")
        assert context.status_code == 200, context.text
        text = context.text
        assert marker in text and invoice["number"] in text
        for private in ("9123456789", "leak.secret@example.com", "Leak Check Person"):
            assert private not in text

    with https_client() as owner_b:
        register_account(owner_b, "ai-leak-b")
        for agent in ("business", "finance", "customer", "sales"):
            other = owner_b.get(f"/assistant/context?agent={agent}")
            assert other.status_code == 200, other.text
            assert marker not in other.text and invoice["number"] not in other.text


def test_roles_gate_agents_and_sections():
    with https_client() as owner:
        _, _, resp = register_account(owner, "ai-roles-owner")
        org_id = resp.json()["organization"]["id"]

        with https_client() as staff:
            register_account(staff, "ai-roles-staff")
            _join(staff, org_id, "staff")
            assert staff.get("/assistant/context?agent=finance").status_code == 403
            assert staff.post("/assistant/messages", json={"agent": "finance", "text": "hi"}).status_code == 403
            business = staff.get("/assistant/context?agent=business").json()
            assert "finance" not in {s["key"] for s in business["sections"]}
            assert {w["key"] for w in business["withheld"]} == {"finance", "receivables", "at_risk"}

        with https_client() as accountant:
            register_account(accountant, "ai-roles-acct")
            _join(accountant, org_id, "accountant")
            assert accountant.get("/assistant/context?agent=customer").status_code == 403
            assert accountant.get("/assistant/context?agent=sales").status_code == 403
            business = accountant.get("/assistant/context?agent=business").json()
            assert "finance" in {s["key"] for s in business["sections"]}
            assert {w["key"] for w in business["withheld"]} == {"customers", "followups"}


def test_monthly_limit_is_enforced_before_any_provider_call():
    with https_client() as client:
        _, _, resp = register_account(client, "ai-limit")
        org_id = resp.json()["organization"]["id"]
        usage = client.get("/assistant/usage").json()
        if not usage["configured"]:
            refused = client.post("/assistant/messages", json={"agent": "business", "text": "hello"})
            assert refused.status_code == 503 and "set up" in refused.json()["detail"]
            return
        get_mongo_db_sync().ai_usage_counters.update_one(
            {"org_id": org_id, "period": usage["period"]},
            {"$set": {"requests": usage["requests_limit"], "input_tokens": 0, "output_tokens": 0, "cost_micros_inr": 0, "created_at": "t", "updated_at": "t"}},
            upsert=True,
        )
        refused = client.post("/assistant/messages", json={"agent": "business", "text": "hello"})
        assert refused.status_code == 429, refused.text
        assert "25 AI requests" in refused.json()["detail"]
        assert client.get("/assistant/messages").json() == []
        assert get_mongo_db_sync().ai_usage.count_documents({"org_id": org_id}) == 0
        assert client.get("/assistant/usage").json()["requests_remaining"] == 0


def test_chat_input_is_validated():
    with https_client() as client:
        register_account(client, "ai-validate")
        assert client.post("/assistant/messages", json={"agent": "automation", "text": "x"}).status_code == 422
        assert client.post("/assistant/messages", json={"agent": "business", "text": "   "}).status_code == 422
        assert client.post("/assistant/messages", json={"agent": "business", "text": "x" * 2001}).status_code == 422
        assert client.delete("/assistant/messages").status_code == 204
