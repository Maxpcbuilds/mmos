"""Criterion: Overview + Security activity are real (API: audit activity log + customer-linked data)."""

from .helpers import register_account, https_client


def test_activity_log_and_overview_customer_signal():
    with https_client() as client:
        email, _, resp = register_account(client, "activity")
        assert resp.status_code == 201

        activity = client.get("/auth/activity")
        assert activity.status_code == 200
        events = activity.json() if isinstance(activity.json(), list) else activity.json().get("events", [])
        assert any("created" in str(e).lower() or "account" in str(e).lower() for e in events), events

        create = client.post(
            "/customers",
            json={
                "name": "tscheck-activity-customer",
                "contact_person": "Act Person",
                "phone": "9988776655",
                "email": "act@example.com",
                "state_code": "29",
                "next_follow_up": "2026-12-31",
            },
        )
        assert create.status_code == 201, create.text

        activity_after = client.get("/auth/activity")
        assert activity_after.status_code == 200
        events_after = activity_after.json() if isinstance(activity_after.json(), list) else activity_after.json().get("events", [])
        assert len(events_after) >= len(events)
        assert any("customer" in str(e).lower() for e in events_after), events_after

        me = client.get("/auth/me")
        assert me.status_code == 200
        assert "today" in me.json()
