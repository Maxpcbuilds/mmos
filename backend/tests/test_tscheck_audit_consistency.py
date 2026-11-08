"""Criterion: Transactional multi-document operations and audit consistency hold.

Registration's own all-or-nothing creation is covered in test_tscheck_registration.py
(test_register_creates_exactly_one_of_each_related_record). This file checks that other
sensitive transactional actions (org update, customer create) leave an organization-scoped
audit trail, and that the audit log never leaks across organizations.
"""

from .helpers import register_account, https_client


def test_business_actions_produce_org_scoped_audit_records():
    with https_client() as client:
        email, _, resp = register_account(client, "audit-owner")
        assert resp.status_code == 201

        before = client.get("/auth/activity")
        assert before.status_code == 200
        before_count = len(before.json())

        update = client.put("/organization", json={
            "name": "TsCheck Audit Biz", "city": "Chennai", "address": "9 Audit Ave", "state_code": "33",
        })
        assert update.status_code == 200, update.text

        create = client.post("/customers", json={
            "name": "tscheck-audit-customer", "contact_person": "Audit Person", "phone": "9876500002",
            "email": "auditcust@example.com", "state_code": "33",
        })
        assert create.status_code == 201, create.text

        after = client.get("/auth/activity")
        assert after.status_code == 200
        events = after.json()
        assert len(events) >= before_count + 2
        joined = " ".join(str(e) for e in events).lower()
        assert "business profile saved" in joined
        assert "tscheck-audit-customer" in joined


def test_audit_log_not_visible_across_organizations():
    with https_client() as client_a, https_client() as client_b:
        _, _, resp_a = register_account(client_a, "audit-iso-a")
        assert resp_a.status_code == 201
        _, _, resp_b = register_account(client_b, "audit-iso-b")
        assert resp_b.status_code == 201

        marker = "tscheck-audit-iso-marker-customer"
        create = client_a.post("/customers", json={
            "name": marker, "contact_person": "Marker Person", "phone": "9876500003",
            "email": "marker@example.com", "state_code": "29",
        })
        assert create.status_code == 201, create.text

        activity_b = client_b.get("/auth/activity")
        assert activity_b.status_code == 200
        assert marker not in str(activity_b.json())
