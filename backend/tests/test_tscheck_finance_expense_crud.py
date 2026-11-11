"""Criterion: Expense records are tenant-scoped and return valid response data.

A finance-authorized user can create, list and delete an expense with amount/GST/method
fields; the POST returns 201 and no response serialization error.
"""

from datetime import date, timedelta

from .helpers import https_client, register_account

EXPENSE_DATE = (date.today() + timedelta(days=2)).isoformat()


def test_create_list_delete_expense():
    with https_client() as client:
        register_account(client, "fin-expense-crud")
        body = {
            "date": EXPENSE_DATE, "category": "Software", "vendor": "tscheck-expense-vendor",
            "amount_paise": 75000, "gst_paise": 13500, "method": "UPI", "note": "tscheck note",
        }
        created = client.post("/finance/expenses", json=body)
        assert created.status_code == 201, created.text
        expense = created.json()
        assert expense["vendor"] == body["vendor"]
        assert expense["amount_paise"] == body["amount_paise"]
        assert expense["gst_paise"] == body["gst_paise"]
        assert expense["method"] == body["method"]
        assert "id" in expense and "org_id" not in expense and "_id" not in expense

        listed = client.get("/finance/expenses")
        assert listed.status_code == 200, listed.text
        assert any(e["id"] == expense["id"] for e in listed.json())

        deleted = client.delete(f"/finance/expenses/{expense['id']}")
        assert deleted.status_code == 204, deleted.text

        after_delete = client.get("/finance/expenses")
        assert all(e["id"] != expense["id"] for e in after_delete.json())


def test_expense_gst_exceeding_amount_rejected():
    with https_client() as client:
        register_account(client, "fin-expense-badgst")
        resp = client.post("/finance/expenses", json={
            "date": EXPENSE_DATE, "category": "Software", "vendor": "tscheck-badgst-vendor",
            "amount_paise": 1000, "gst_paise": 5000, "method": "Cash",
        })
        assert resp.status_code == 422, resp.text


def test_expenses_are_tenant_scoped():
    with https_client() as owner_a:
        register_account(owner_a, "fin-expense-tenant-a")
        created = owner_a.post("/finance/expenses", json={
            "date": EXPENSE_DATE, "category": "Rent", "vendor": "tscheck-tenant-a-vendor",
            "amount_paise": 20000, "method": "Cash",
        })
        assert created.status_code == 201, created.text
        expense_id = created.json()["id"]

    with https_client() as owner_b:
        register_account(owner_b, "fin-expense-tenant-b")
        listed = owner_b.get("/finance/expenses")
        assert listed.status_code == 200
        assert all(e["id"] != expense_id for e in listed.json())
