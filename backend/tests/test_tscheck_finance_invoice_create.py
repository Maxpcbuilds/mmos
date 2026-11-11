"""Criterion: Creating an invoice is tenant-scoped and server-calculated.

A valid invoice for an owned customer receives an FY-scoped number and integer-paise
subtotal/GST/round-off/total; another tenant cannot use its customer ID.
"""

from datetime import date, timedelta

from .helpers import https_client, register_account

CUSTOMER_BODY = {
    "name": "tscheck-finance-customer",
    "contact_person": "Jane Doe",
    "phone": "9123456781",
    "email": "jane.fin@example.com",
    "state_code": "29",
    "segment": "lead",
}

TODAY = date.today()
ISSUE_DATE = TODAY.isoformat()
DUE_DATE = (TODAY + timedelta(days=30)).isoformat()


def _expected_fy(value: date) -> str:
    start = value.year if value.month >= 4 else value.year - 1
    return f"{start}-{str(start + 1)[-2:]}"


def _create_customer(client):
    resp = client.post("/customers", json=CUSTOMER_BODY)
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def test_create_invoice_is_server_calculated_with_fy_number():
    with https_client() as client:
        register_account(client, "fin-invoice-create")
        customer_id = _create_customer(client)

        body = {
            "customer_id": customer_id,
            "issue_date": ISSUE_DATE,
            "due_date": DUE_DATE,
            "lines": [
                {"description": "tscheck line one", "sac": "998361", "qty": 2, "rate_paise": 150000, "gst_rate": 18},
                {"description": "tscheck line two", "sac": "998361", "qty": 1, "rate_paise": 99999, "gst_rate": 18},
            ],
        }
        resp = client.post("/finance/invoices", json=body)
        assert resp.status_code == 201, resp.text
        invoice = resp.json()

        assert invoice["number"].startswith(f"INV/{_expected_fy(TODAY)}/")
        assert invoice["status"] == "draft"
        assert invoice["currency"] == "INR"

        expected_subtotal = 2 * 150000 + 99999
        assert invoice["subtotal_paise"] == expected_subtotal
        # No GSTIN on this fresh org -> gst disabled, zero tax, total rounds to nearest rupee.
        assert invoice["gst_enabled"] is False
        assert invoice["cgst_paise"] == 0
        assert invoice["sgst_paise"] == 0
        assert invoice["igst_paise"] == 0
        assert invoice["total_paise"] % 100 == 0
        assert invoice["total_paise"] == invoice["subtotal_paise"] + invoice["round_off_paise"]
        assert all(isinstance(invoice[k], int) for k in ("subtotal_paise", "cgst_paise", "sgst_paise", "round_off_paise", "total_paise"))

        # Listing shows the same invoice scoped to this org.
        listed = client.get("/finance/invoices")
        assert listed.status_code == 200
        assert any(i["id"] == invoice["id"] for i in listed.json())


def test_another_tenant_cannot_invoice_against_foreign_customer_id():
    with https_client() as owner_a:
        register_account(owner_a, "fin-invoice-tenant-a")
        customer_id = _create_customer(owner_a)

    with https_client() as owner_b:
        register_account(owner_b, "fin-invoice-tenant-b")
        body = {
            "customer_id": customer_id,
            "issue_date": ISSUE_DATE,
            "due_date": DUE_DATE,
            "lines": [{"description": "tscheck cross-tenant", "sac": "998361", "qty": 1, "rate_paise": 10000, "gst_rate": 18}],
        }
        resp = owner_b.post("/finance/invoices", json=body)
        assert resp.status_code == 404, resp.text
