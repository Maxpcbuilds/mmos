"""Criterion: Payment reminders — overdue/due-soon queue, fact-checked drafts, reminder log.

Draft assertions hold for both sources: an AI draft must pass the server's fact check and the
template quotes the facts directly, so the invoice number and balance always appear verbatim.
To avoid spending AI credits the org's monthly allowance is exhausted first, forcing the template.
"""

import hashlib
import uuid
from datetime import date, timedelta

from .helpers import get_mongo_db_sync, https_client, register_account

TODAY = date.today()


def _iso(days: int) -> str:
    return (TODAY + timedelta(days=days)).isoformat()


def _setup(client, slug):
    _, _, resp = register_account(client, slug)
    org_id = resp.json()["organization"]["id"]
    customer = client.post("/customers", json={"name": f"tscheck {slug} client", "contact_person": "Arjun Test", "phone": "9123456781", "email": "remind@example.com", "state_code": "29", "segment": "retainer"})
    assert customer.status_code == 201, customer.text

    def invoice(issue, due, send=True):
        created = client.post("/finance/invoices", json={"customer_id": customer.json()["id"], "issue_date": _iso(issue), "due_date": _iso(due), "lines": [{"description": "tscheck reminder line", "sac": "998361", "qty": 1, "rate_paise": 100000, "gst_rate": 18}]})
        assert created.status_code == 201, created.text
        if send:
            assert client.patch(f"/finance/invoices/{created.json()['id']}/status", json={"status": "sent"}).status_code == 200
        return created.json()

    return org_id, {"overdue": invoice(-40, -10), "soon": invoice(-5, 3), "later": invoice(-1, 30), "draft": invoice(-2, -1, send=False)}


def _exhaust_ai(client, org_id):
    period = client.get("/assistant/usage").json()["period"]
    get_mongo_db_sync().ai_usage_counters.update_one(
        {"org_id": org_id, "period": period},
        {"$set": {"requests": 25, "input_tokens": 0, "output_tokens": 0, "cost_micros_inr": 0, "created_at": "t", "updated_at": "t"}},
        upsert=True,
    )


def test_queue_lists_overdue_then_due_soon_only():
    with https_client() as client:
        _, invoices = _setup(client, "remind-queue")
        queue = client.get("/finance/reminders")
        assert queue.status_code == 200, queue.text
        body = queue.json()
        assert [item["number"] for item in body["items"]] == [invoices["overdue"]["number"], invoices["soon"]["number"]]
        assert body["items"][0]["days_overdue"] == 10 and body["items"][0]["bucket"] == "overdue"
        assert body["items"][1]["days_overdue"] == -3 and body["items"][1]["bucket"] == "due_soon"
        assert body["overdue_count"] == 1 and body["overdue_paise"] == invoices["overdue"]["total_paise"]
        assert body["items"][0]["phone"] == "9123456781" and body["items"][0]["reminder_count"] == 0


def test_draft_quotes_exact_facts_and_log_is_recorded():
    with https_client() as client:
        org_id, invoices = _setup(client, "remind-draft")
        _exhaust_ai(client, org_id)
        overdue = invoices["overdue"]
        draft = client.post(f"/finance/invoices/{overdue['id']}/reminder-draft", json={"tone": "firm"})
        assert draft.status_code == 200, draft.text
        body = draft.json()
        assert body["source"] == "template" and body["notice"]
        # Test businesses have no GSTIN, so the ₹1,000 line carries no GST.
        assert overdue["total_paise"] == 100000
        assert overdue["number"] in body["text"] and "₹1,000.00" in body["text"]

        assert client.post(f"/finance/invoices/{invoices['draft']['id']}/reminder-draft", json={"tone": "friendly"}).status_code == 400
        assert client.post(f"/finance/invoices/{invoices['draft']['id']}/reminders", json={"channel": "email"}).status_code == 400

        logged = client.post(f"/finance/invoices/{overdue['id']}/reminders", json={"channel": "whatsapp", "note": "tscheck"})
        assert logged.status_code == 201, logged.text
        assert [r["channel"] for r in logged.json()["reminders"]] == ["whatsapp"]
        item = client.get("/finance/reminders").json()["items"][0]
        assert item["reminder_count"] == 1 and item["last_reminder_channel"] == "whatsapp" and item["last_reminder_on"] == logged.json()["reminders"][0]["sent_on"]
        actions = [event["action"] for event in client.get("/auth/activity").json()]
        assert "invoice.reminder_logged" in actions


def test_reminders_are_tenant_scoped_and_role_gated():
    with https_client() as owner:
        org_id, invoices = _setup(owner, "remind-tenant")
        target = invoices["overdue"]["id"]

        with https_client() as other:
            register_account(other, "remind-other")
            assert other.get("/finance/reminders").json()["items"] == []
            assert other.post(f"/finance/invoices/{target}/reminder-draft", json={"tone": "friendly"}).status_code == 404
            assert other.post(f"/finance/invoices/{target}/reminders", json={"channel": "phone"}).status_code == 404

        with https_client() as staff:
            register_account(staff, "remind-staff")
            db = get_mongo_db_sync()
            token_hash = hashlib.sha256(staff.cookies["mx_session"].encode()).hexdigest()
            user_id = db.sessions.find_one({"token_hash": token_hash})["user_id"]
            db.memberships.update_one({"org_id": org_id, "user_id": user_id}, {"$set": {"role": "staff"}, "$setOnInsert": {"id": str(uuid.uuid4())}}, upsert=True)
            db.sessions.update_one({"token_hash": token_hash}, {"$set": {"org_id": org_id}})
            assert staff.get("/finance/reminders").status_code == 403
            assert staff.post(f"/finance/invoices/{target}/reminders", json={"channel": "phone"}).status_code == 403
