"""Criterion: Customers CRUD saved to DB (API layer)."""

import pytest

from .helpers import register_account, https_client


CUSTOMER_BODY = {
    "name": "tscheck-crud-customer",
    "contact_person": "Jane Doe",
    "phone": "9123456780",
    "email": "jane.doe@example.com",
    "state_code": "29",
    "segment": "lead",
}


@pytest.fixture
def customer_client():
    with https_client() as client:
        _, _, registered = register_account(client, "cust-crud")
        assert registered.status_code == 201, registered.text
        yield client


@pytest.fixture
def created_customer(customer_client):
    created = customer_client.post("/customers", json=CUSTOMER_BODY)
    assert created.status_code == 201, created.text
    yield customer_client, created.json()


def test_create_and_list_customer(customer_client):
    assert customer_client.get("/customers").status_code == 200
    created = customer_client.post("/customers", json=CUSTOMER_BODY)
    assert created.status_code == 201, created.text
    assert created.json()["name"] == CUSTOMER_BODY["name"]


def test_add_customer_activity(created_customer):
    client, customer = created_customer
    note = client.post(f'/customers/{customer["id"]}/notes', json={"type": "call", "note": "tscheck first call"})
    assert note.status_code in (200, 201), note.text
    detail = client.get(f'/customers/{customer["id"]}')
    assert detail.status_code == 200
    assert any("tscheck first call" in row.get("note", "") for row in detail.json().get("notes", []))


def test_update_customer(created_customer):
    client, customer = created_customer
    updated_body = {**CUSTOMER_BODY, "name": "tscheck-crud-customer-edited"}
    updated = client.put(f'/customers/{customer["id"]}', json=updated_body)
    assert updated.status_code == 200, updated.text
    assert updated.json()["name"] == updated_body["name"]


def test_reject_invalid_customer_phone(customer_client):
    invalid = customer_client.post("/customers", json={**CUSTOMER_BODY, "name": "tscheck-crud-badphone", "phone": "123"})
    assert invalid.status_code == 422, invalid.text


def test_delete_customer(created_customer):
    client, customer = created_customer
    deleted = client.delete(f'/customers/{customer["id"]}')
    assert deleted.status_code in (200, 204), deleted.text
    assert client.get(f'/customers/{customer["id"]}').status_code == 404