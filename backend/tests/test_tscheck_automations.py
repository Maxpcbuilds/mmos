"""Criterion (Phase 8): automations follow the plan and roles; the bell shows real, per-person, per-business
notifications; preferences respect roles; unsubscribe links work without signing in and need a button press.

Automations are switched off again at the end of each test, so the live scheduler never emails test data.
"""

import hashlib
import secrets
import uuid
from datetime import date, timedelta

import httpx

from .helpers import HTTPS_API_URL, get_mongo_db_sync, https_client, register_account


def _join(member: httpx.Client, org_id: str, role: str) -> str:
    db = get_mongo_db_sync()
    token_hash = hashlib.sha256(member.cookies["mx_session"].encode()).hexdigest()
    user_id = db.sessions.find_one({"token_hash": token_hash})["user_id"]
    db.memberships.update_one({"org_id": org_id, "user_id": user_id}, {"$set": {"role": role}, "$setOnInsert": {"id": str(uuid.uuid4())}}, upsert=True)
    db.sessions.update_one({"token_hash": token_hash}, {"$set": {"org_id": org_id}})
    return user_id


def _customer(client: httpx.Client, name: str, segment: str = "retainer") -> dict:
    resp = client.post("/customers", json={"name": name, "contact_person": "Asha Kumar", "email": f"{uuid.uuid4().hex[:8]}@example.com", "phone": "9123456780",
                                           "state_code": "29", "segment": segment, "source": "Referral"})
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_automations_follow_the_plan():
    with https_client() as owner:
        _, _, resp = register_account(owner, "auto-plan")  # on the Starter trial from sign-up
        org_id = resp.json()["organization"]["id"]
        listing = owner.get("/automations")
        assert listing.status_code == 200, listing.text
        items = {i["key"]: i for i in listing.json()["items"]}
        assert items["payment_reminders"]["required_plan"] == "Starter" and items["payment_reminders"]["entitled"] is True
        assert items["weekly_summary"]["required_plan"] == "Professional" and items["weekly_summary"]["entitled"] is False
        assert set(items) == {"payment_reminders", "payment_receipts", "weekly_summary"}  # nothing "not available yet"
        try:
            resp = owner.put("/automations/payment_reminders", json={"enabled": True, "contact_email": "Accounts@Example.com"})
            assert resp.status_code == 200, resp.text
            assert resp.json()["state"] == "on" and resp.json()["contact_email"] == "accounts@example.com" and resp.json()["next_run_at"]
            assert owner.put("/automations/weekly_summary", json={"enabled": True}).status_code == 403
            upcoming = owner.get("/automations/payment_reminders/upcoming")
            assert upcoming.status_code == 200 and upcoming.json()["items"] == [], upcoming.text
            preview = owner.get("/automations/payment_reminders/preview").json()
            assert preview["sample"] is True and "unsubscribe" in preview["html"].lower() and "<script" not in preview["html"].lower()
            assert owner.get("/automations/activity").status_code == 200
        finally:
            off = owner.put("/automations/payment_reminders", json={"enabled": False})
            assert off.status_code == 200 and off.json()["state"] == "off"

        get_mongo_db_sync().subscriptions.update_one({"org_id": org_id}, {"$set": {"trial.ends_at": "2020-01-01T00:00:00+00:00"}})
        assert owner.put("/automations/payment_reminders", json={"enabled": True}).status_code == 403  # Free has no automatic reminders


def test_roles_for_automations_and_preferences():
    with https_client() as owner, https_client() as accountant, https_client() as staff:
        _, _, resp = register_account(owner, "auto-roles")
        org_id = resp.json()["organization"]["id"]
        register_account(accountant, "auto-acct")
        register_account(staff, "auto-staff")
        _join(accountant, org_id, "accountant")
        _join(staff, org_id, "staff")

        assert staff.get("/automations").status_code == 403
        assert accountant.get("/automations").status_code == 200
        assert accountant.get("/automations").json()["can_manage"] is False
        assert accountant.put("/automations/payment_reminders", json={"enabled": False}).status_code == 403

        prefs = staff.get("/notifications/preferences").json()
        assert [i["key"] for i in prefs["items"]] == ["leads", "follow_ups"]
        assert staff.put("/notifications/preferences", json={"values": {"overdue": True}}).status_code == 403
        saved = accountant.put("/notifications/preferences", json={"values": {"payments": False}})
        assert saved.status_code == 200 and {i["key"]: i["enabled"] for i in saved.json()["items"]}["payments"] is False
        assert accountant.put("/notifications/preferences", json={"values": {"bogus": True}}).status_code == 422


def test_bell_shows_real_events_to_the_right_people():
    with https_client() as owner, https_client() as accountant, https_client() as staff, https_client() as outsider:
        _, _, resp = register_account(owner, "bell-owner")
        org_id = resp.json()["organization"]["id"]
        register_account(accountant, "bell-acct")
        register_account(staff, "bell-staff")
        register_account(outsider, "bell-outsider")
        _join(accountant, org_id, "accountant")
        _join(staff, org_id, "staff")

        _customer(owner, "Nova Fitness", segment="lead")
        client = _customer(owner, "Kaveri Organics")
        today = date.today()
        invoice = owner.post("/finance/invoices", json={"customer_id": client["id"], "issue_date": (today - timedelta(days=3)).isoformat(),
                                                        "due_date": (today + timedelta(days=10)).isoformat(),
                                                        "lines": [{"description": "Retainer", "sac": "998361", "qty": 1, "rate_paise": 100000, "gst_rate": 18}]}).json()
        assert owner.patch(f"/finance/invoices/{invoice['id']}/status", json={"status": "sent"}).status_code == 200
        assert owner.post(f"/finance/invoices/{invoice['id']}/payments", json={"amount_paise": 5000, "method": "upi", "received_on": today.isoformat(), "note": ""}).status_code == 201

        staff_box = staff.get("/notifications").json()
        acct_box = accountant.get("/notifications").json()
        owner_box = owner.get("/notifications").json()
        assert any(n["title"] == "New lead" and "Nova Fitness" in n["detail"] for n in staff_box["items"])
        assert not any(n["category"] == "payments" for n in staff_box["items"])  # staff never see money
        assert any(n["category"] == "payments" and invoice["number"] in n["detail"] for n in acct_box["items"])
        assert owner_box["unread"] == 0  # the person who acted isn't notified about their own action

        first = acct_box["items"][0]["id"]
        assert outsider.post(f"/notifications/{first}/read").status_code == 404
        assert accountant.post(f"/notifications/{first}/read").status_code == 204
        assert accountant.post("/notifications/read-all").status_code == 204
        assert accountant.get("/notifications").json()["unread"] == 0
        assert all(n["link"].startswith("/app/") for n in staff_box["items"] + acct_box["items"])


def test_unsubscribe_link_needs_a_button_press_and_no_login():
    with https_client() as owner:
        _, _, resp = register_account(owner, "unsub-owner")
        org_id = resp.json()["organization"]["id"]
    token = secrets.token_urlsafe(24)
    db = get_mongo_db_sync()
    db.email_subscriptions.insert_one({"org_id": org_id, "category": "payment_reminders", "email": "billing@kaveri-test.in", "token": token, "unsubscribed": False, "user_id": None})

    with httpx.Client(base_url=HTTPS_API_URL, timeout=30) as anon:
        info = anon.get(f"/notifications/unsubscribe?token={token}")
        assert info.status_code == 200 and info.json() == {"business": "TsCheck Biz unsub-owner", "email_masked": "bi****@kaveri-test.in",
                                                           "category_label": "Payment reminder emails", "unsubscribed": False}
        assert anon.get(f"/notifications/unsubscribe?token={'x' * 32}").status_code == 404
        assert anon.post("/notifications/unsubscribe", json={"token": token}).status_code == 403  # CSRF still required
    with https_client() as visitor:  # signed out, but with the CSRF token a browser would have
        done = visitor.post("/notifications/unsubscribe", json={"token": token, "unsubscribe": True})
        assert done.status_code == 200 and done.json()["unsubscribed"] is True
        assert db.email_subscriptions.find_one({"token": token})["unsubscribed"] is True
        assert visitor.post("/notifications/unsubscribe", json={"token": token, "unsubscribe": False}).json()["unsubscribed"] is False
    assert db.audit_logs.find_one({"org_id": org_id, "action": "email.unsubscribed"})["detail"] == "bi****@kaveri-test.in · payment_reminders"
