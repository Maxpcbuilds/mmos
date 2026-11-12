"""Criterion: Phase 6 sales analytics — accurate tenant-scoped aggregates, honest forecasts, rules-based risk.

Pure aggregation and forecast accuracy against fixtures lives in test_unit_analytics.py; these
tests check the live endpoints: totals match what was invoiced, scoping, roles and validation.
"""

import hashlib
import uuid
from datetime import date, timedelta

from .helpers import get_mongo_db_sync, https_client, register_account

TODAY = date.today()


def _iso(days: int) -> str:
    return (TODAY + timedelta(days=days)).isoformat()


def _seed(client, slug):
    _, _, resp = register_account(client, slug)
    customer = client.post("/customers", json={"name": f"tscheck {slug} buyer", "contact_person": "Analytics Tester", "phone": "9123456782", "email": "analytics@example.com", "state_code": "29", "segment": "retainer", "source": "Referral"})
    assert customer.status_code == 201, customer.text
    totals = []
    for issue, due, send in ((-20, -5, True), (-3, 25, True), (-1, 30, False)):
        created = client.post("/finance/invoices", json={"customer_id": customer.json()["id"], "issue_date": _iso(issue), "due_date": _iso(due), "lines": [{"description": "Analytics retainer", "sac": "998361", "qty": 1, "rate_paise": 300000, "gst_rate": 18}]})
        assert created.status_code == 201, created.text
        if send:
            assert client.patch(f"/finance/invoices/{created.json()['id']}/status", json={"status": "sent"}).status_code == 200
            totals.append(created.json()["total_paise"])
    return resp.json()["organization"]["id"], customer.json(), sum(totals)


def test_summary_matches_invoiced_totals_and_excludes_drafts():
    with https_client() as client:
        _, customer, billed = _seed(client, "analytics-sum")
        resp = client.get("/analytics/summary?months=6")
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert len(body["months"]) == 6 and body["months"][-1]["partial"] is True
        assert sum(m["billed_paise"] for m in body["months"]) == billed
        assert body["kpis"]["window_billed_paise"] == billed and body["kpis"]["active_customers"] == 1
        assert body["top_customers"][0]["customer_id"] == customer["id"] and body["top_customers"][0]["billed_paise"] == billed
        assert body["services"][0]["name"] == "Analytics retainer" and body["services"][0]["share_pct"] == 100.0
        assert body["lead_sources"] == [{"source": "Referral", "customers": 1, "paying": 1, "conversion_pct": 100.0}]
        assert client.get("/analytics/summary?months=7").status_code == 422


def test_forecast_needs_history_and_at_risk_flags_overdue():
    with https_client() as client:
        _, customer, _ = _seed(client, "analytics-risk")
        forecast = client.get("/analytics/forecast")
        assert forecast.status_code == 200, forecast.text
        assert forecast.json()["status"] == "insufficient_data" and forecast.json()["forecast"] == []
        risk = client.get("/analytics/at-risk")
        assert risk.status_code == 200, risk.text
        flagged = {row["customer_id"]: row for row in risk.json()}
        assert customer["id"] in flagged and flagged[customer["id"]]["overdue_paise"] > 0


def test_analytics_scoped_and_role_gated():
    with https_client() as owner:
        org_id, customer, _ = _seed(owner, "analytics-scope")

        with https_client() as other:
            register_account(other, "analytics-other")
            body = other.get("/analytics/summary").json()
            assert body["kpis"]["window_billed_paise"] == 0 and body["top_customers"] == []
            assert customer["id"] not in {row["customer_id"] for row in other.get("/analytics/at-risk").json()}

        with https_client() as staff:
            register_account(staff, "analytics-staff")
            db = get_mongo_db_sync()
            token_hash = hashlib.sha256(staff.cookies["mx_session"].encode()).hexdigest()
            user_id = db.sessions.find_one({"token_hash": token_hash})["user_id"]
            db.memberships.update_one({"org_id": org_id, "user_id": user_id}, {"$set": {"role": "staff"}, "$setOnInsert": {"id": str(uuid.uuid4())}}, upsert=True)
            db.sessions.update_one({"token_hash": token_hash}, {"$set": {"org_id": org_id}})
            for path in ("/analytics/summary", "/analytics/forecast", "/analytics/at-risk"):
                assert staff.get(path).status_code == 403
