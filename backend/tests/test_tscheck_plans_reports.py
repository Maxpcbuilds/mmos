"""Criterion (Phase 7 completion): plan limits and features are enforced with a clear 402 reason and
never remove existing data; the live report library works for finance roles; subscription bills are
tenant-scoped; plan changes need a paid plan. Runs against the deployed preview (no Razorpay calls).
"""

import uuid
from datetime import date

from .helpers import get_mongo_db_sync, https_client, register_account


def _customer(client, name: str):
    return client.post("/customers", json={"name": name, "contact_person": "Ravi", "email": f"{uuid.uuid4().hex[:8]}@example.com",
                                           "phone": "9845012345", "state_code": "29", "segment": "retainer"})


def test_free_plan_limits_and_features():
    with https_client() as owner:
        _, _, resp = register_account(owner, "plans-free")
        org_id = resp.json()["organization"]["id"]
        sub = owner.get("/billing/subscription").json()
        assert sub["plan"] == "free" and sub["features"]["analytics"] is False
        assert sub["usage"]["customers"] == {"used": 0, "limit": 25}

        now = date.today().isoformat() + "T00:00:00+00:00"
        get_mongo_db_sync().customers.insert_many([{"id": str(uuid.uuid4()), "org_id": org_id, "name": f"Seed {n}", "contact_person": "Ravi",
                                                    "email": f"s{n}@example.com", "phone": "9845012345", "city": "", "source": "", "segment": "retainer",
                                                    "state_code": "29", "notes": [], "created_at": now, "updated_at": now} for n in range(25)])
        refused = _customer(owner, "Customer 26")
        assert refused.status_code == 402 and "25 customers" in refused.json()["detail"]
        assert len(owner.get("/customers").json()) == 25  # nothing hidden or removed

        assert owner.get("/analytics/summary?months=6").json()["full"] is False
        assert owner.get("/analytics/forecast").status_code == 402
        assert owner.get("/assistant/context?agent=finance").status_code == 402
        assert owner.get("/assistant/context?agent=business").status_code == 200

        assert owner.post("/billing/trial").status_code == 201
        assert _customer(owner, "Customer 26").status_code == 201
        assert owner.get("/assistant/context?agent=finance").status_code == 200
        assert owner.get("/analytics/forecast").status_code == 402  # Professional feature


def test_reports_and_bills_are_role_and_tenant_scoped():
    with https_client() as owner, https_client() as other:
        register_account(owner, "reports-owner")
        register_account(other, "reports-other")
        assert _customer(owner, "Pixel Kart").status_code == 201
        for key in ("pnl", "gst", "outstanding", "sales", "customers"):
            report = owner.get(f"/reports/{key}?period=this_fy")
            assert report.status_code == 200, report.text
            assert report.json()["key"] == key and report.json()["sections"]
        assert owner.get("/reports/sales?period=custom&start=2026-05-01&end=2026-01-01").status_code == 422
        csv = owner.get("/reports/customers/csv?period=this_fy")
        assert csv.status_code == 200 and csv.headers["content-type"].startswith("text/csv") and "Pixel Kart" in csv.text
        assert "Pixel Kart" not in other.get("/reports/customers/csv?period=this_fy").text

        assert owner.get("/billing/bills").json() == []
        assert owner.get(f"/billing/bills/{uuid.uuid4()}").status_code == 404
        preview = owner.get("/billing/change/preview?plan_key=professional").json()
        assert preview["blocker"] and "autopay" in preview["blocker"]
