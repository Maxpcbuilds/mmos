"""Criterion: Business profile saved (API layer)."""

from .helpers import register_account, https_client


def test_business_profile_update_persists():
    with https_client() as client:
        email, _, resp = register_account(client, "profile")
        assert resp.status_code == 201

        get_before = client.get("/organization")
        assert get_before.status_code == 200
        assert "org_id" not in get_before.json()

        update = client.put(
            "/organization",
            json={
                "name": "TsCheck Biz profile",
                "city": "Mumbai",
                "address": "123 Tscheck Street",
                "state_code": "27",
                "gstin": "27ABCPN1234F1Z5",
                "pan": "ABCPN1234F",
            },
        )
        assert update.status_code == 200, update.text
        body = update.json()
        assert body["city"] == "Mumbai"
        assert body["state_code"] == "27"

        get_after = client.get("/organization")
        assert get_after.status_code == 200
        assert get_after.json()["city"] == "Mumbai"
        assert get_after.json()["address"] == "123 Tscheck Street"


def test_business_profile_invalid_gstin_rejected():
    with https_client() as client:
        email, _, resp = register_account(client, "profile-invalid")
        assert resp.status_code == 201

        bad = client.put("/organization", json={"gstin": "not-a-gstin"})
        assert bad.status_code == 422, bad.text
