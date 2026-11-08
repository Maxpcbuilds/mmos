"""Criterion: Strict data separation between businesses (API)."""

from .helpers import register_account, https_client


def test_cross_org_customer_isolation():
    with https_client() as client_a, https_client() as client_b:
        email_a, _, resp_a = register_account(client_a, "iso-a")
        assert resp_a.status_code == 201
        email_b, _, resp_b = register_account(client_b, "iso-b")
        assert resp_b.status_code == 201

        create = client_a.post(
            "/customers",
            json={
                "name": "tscheck-iso-customer",
                "contact_person": "Contact A",
                "phone": "9876543210",
                "email": "contact.a@example.com",
                "state_code": "29",
            },
        )
        assert create.status_code == 201, create.text
        cust_id = create.json()["id"]
        assert "org_id" not in create.json()

        list_b = client_b.get("/customers")
        assert list_b.status_code == 200
        body_b = list_b.json()
        rows_b = body_b.get("customers", body_b) if isinstance(body_b, dict) else body_b
        assert all(c["id"] != cust_id for c in rows_b)

        get_b = client_b.get(f"/customers/{cust_id}")
        assert get_b.status_code == 404, get_b.text

        put_b = client_b.put(
            f"/customers/{cust_id}",
            json={
                "name": "hacked",
                "contact_person": "Hacker",
                "phone": "9876543210",
                "email": "hacker@example.com",
                "state_code": "29",
            },
        )
        assert put_b.status_code == 404, put_b.text

        del_b = client_b.delete(f"/customers/{cust_id}")
        assert del_b.status_code == 404, del_b.text

        note_b = client_b.post(f"/customers/{cust_id}/notes", json={"type": "note", "note": "hacked note"})
        assert note_b.status_code == 404, note_b.text

        get_a = client_a.get(f"/customers/{cust_id}")
        assert get_a.status_code == 200
        assert "org_id" not in get_a.json()


def test_unauthenticated_customers_401():
    with https_client() as anon:
        resp = anon.get("/customers")
        assert resp.status_code == 401
