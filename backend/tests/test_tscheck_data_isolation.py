"""Criterion: Strict data separation between businesses (API)."""

from .helpers import register_account, https_client


def _register_isolated_business(client, slug: str) -> None:
    _, _, response = register_account(client, slug)
    assert response.status_code == 201, response.text


def _create_private_customer(client) -> str:
    response = client.post(
        "/customers",
        json={
            "name": "tscheck-iso-customer",
            "contact_person": "Contact A",
            "phone": "9876543210",
            "email": "contact.a@example.com",
            "state_code": "29",
        },
    )
    assert response.status_code == 201, response.text
    assert "org_id" not in response.json()
    return response.json()["id"]


def _assert_cross_org_writes_hidden(client, customer_id: str) -> None:
    replacement = {
        "name": "hacked",
        "contact_person": "Hacker",
        "phone": "9876543210",
        "email": "hacker@example.com",
        "state_code": "29",
    }
    assert client.get(f"/customers/{customer_id}").status_code == 404
    assert client.put(f"/customers/{customer_id}", json=replacement).status_code == 404
    assert client.delete(f"/customers/{customer_id}").status_code == 404
    assert client.post(f"/customers/{customer_id}/notes", json={"type": "note", "note": "hacked note"}).status_code == 404


def test_cross_org_customer_isolation():
    with https_client() as client_a, https_client() as client_b:
        _register_isolated_business(client_a, "iso-a")
        _register_isolated_business(client_b, "iso-b")
        cust_id = _create_private_customer(client_a)

        list_b = client_b.get("/customers")
        assert list_b.status_code == 200
        body_b = list_b.json()
        rows_b = body_b.get("customers", body_b) if isinstance(body_b, dict) else body_b
        assert all(c["id"] != cust_id for c in rows_b)

        _assert_cross_org_writes_hidden(client_b, cust_id)

        get_a = client_a.get(f"/customers/{cust_id}")
        assert get_a.status_code == 200
        assert "org_id" not in get_a.json()


def test_unauthenticated_customers_401():
    with https_client() as anon:
        resp = anon.get("/customers")
        assert resp.status_code == 401
