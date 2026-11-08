"""Criterion: Customers CRUD saved to DB (API layer)."""

from .helpers import register_account, https_client


def test_customer_crud_lifecycle():
    with https_client() as client:
        email, _, resp = register_account(client, "cust-crud")
        assert resp.status_code == 201

        listing = client.get("/customers")
        assert listing.status_code == 200

        create = client.post(
            "/customers",
            json={
                "name": "tscheck-crud-customer",
                "contact_person": "Jane Doe",
                "phone": "9123456780",
                "email": "jane.doe@example.com",
                "state_code": "29",
                "segment": "lead",
            },
        )
        assert create.status_code == 201, create.text
        cust = create.json()
        cust_id = cust["id"]
        assert cust["name"] == "tscheck-crud-customer"

        note = client.post(f"/customers/{cust_id}/notes", json={"type": "call", "note": "tscheck first call"})
        assert note.status_code in (200, 201), note.text

        detail = client.get(f"/customers/{cust_id}")
        assert detail.status_code == 200
        notes = detail.json().get("notes", [])
        assert any("tscheck first call" in n.get("note", "") for n in notes)

        edit = client.put(
            f"/customers/{cust_id}",
            json={
                "name": "tscheck-crud-customer-edited",
                "contact_person": "Jane Doe",
                "phone": "9123456780",
                "email": "jane.doe@example.com",
                "state_code": "29",
                "segment": "lead",
            },
        )
        assert edit.status_code == 200, edit.text
        assert edit.json()["name"] == "tscheck-crud-customer-edited"

        bad_phone = client.post(
            "/customers",
            json={
                "name": "tscheck-crud-badphone",
                "contact_person": "Bad Phone",
                "phone": "123",
                "email": "bad@example.com",
                "state_code": "29",
            },
        )
        assert bad_phone.status_code == 422, bad_phone.text

        delete = client.delete(f"/customers/{cust_id}")
        assert delete.status_code in (200, 204), delete.text

        gone = client.get(f"/customers/{cust_id}")
        assert gone.status_code == 404
