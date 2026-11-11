"""Criterion: Invoice workflow tracks send and payment state.

A draft can be marked sent once; valid payments update paid amount and resolve to
partial or paid; excess/draft payments are rejected.
"""

from datetime import date, timedelta

from .helpers import https_client, register_account

CUSTOMER_BODY = {
    "name": "tscheck-workflow-customer",
    "contact_person": "Workflow Tester",
    "phone": "9123456782",
    "email": "workflow.fin@example.com",
    "state_code": "29",
    "segment": "lead",
}

TODAY = date.today()
ISSUE_DATE = TODAY.isoformat()
DUE_DATE = (TODAY + timedelta(days=30)).isoformat()
PAY_DATE_1 = (TODAY + timedelta(days=5)).isoformat()
PAY_DATE_2 = (TODAY + timedelta(days=6)).isoformat()
PAY_DATE_3 = (TODAY + timedelta(days=7)).isoformat()


def _create_invoice(client, rate_paise=100000):
    customer = client.post("/customers", json=CUSTOMER_BODY)
    assert customer.status_code == 201, customer.text
    body = {
        "customer_id": customer.json()["id"],
        "issue_date": ISSUE_DATE,
        "due_date": DUE_DATE,
        "lines": [{"description": "tscheck workflow line", "sac": "998361", "qty": 1, "rate_paise": rate_paise, "gst_rate": 18}],
    }
    resp = client.post("/finance/invoices", json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_payment_on_draft_invoice_rejected():
    with https_client() as client:
        register_account(client, "fin-wf-draft-pay")
        invoice = _create_invoice(client)
        resp = client.post(f"/finance/invoices/{invoice['id']}/payments", json={
            "amount_paise": 1000, "method": "upi", "received_on": PAY_DATE_1,
        })
        assert resp.status_code == 400, resp.text


def test_mark_sent_once_then_payments_resolve_partial_then_paid_and_excess_rejected():
    with https_client() as client:
        register_account(client, "fin-wf-happy")
        invoice = _create_invoice(client)
        total = invoice["total_paise"]

        sent = client.patch(f"/finance/invoices/{invoice['id']}/status", json={"status": "sent"})
        assert sent.status_code == 200, sent.text
        assert sent.json()["status"] == "sent"

        sent_again = client.patch(f"/finance/invoices/{invoice['id']}/status", json={"status": "sent"})
        assert sent_again.status_code == 409, sent_again.text

        half = total // 2
        partial_payment = client.post(f"/finance/invoices/{invoice['id']}/payments", json={
            "amount_paise": half, "method": "upi", "received_on": PAY_DATE_1, "note": "tscheck partial",
        })
        assert partial_payment.status_code == 201, partial_payment.text
        partial_json = partial_payment.json()
        assert partial_json["paid_paise"] == half
        assert partial_json["status"] == "partial"

        excess = client.post(f"/finance/invoices/{invoice['id']}/payments", json={
            "amount_paise": total, "method": "upi", "received_on": PAY_DATE_2,
        })
        assert excess.status_code == 400, excess.text

        remaining = total - half
        final_payment = client.post(f"/finance/invoices/{invoice['id']}/payments", json={
            "amount_paise": remaining, "method": "bank_transfer", "received_on": PAY_DATE_3,
        })
        assert final_payment.status_code == 201, final_payment.text
        final_json = final_payment.json()
        assert final_json["paid_paise"] == total
        assert final_json["status"] == "paid"
        assert len(final_json["payments"]) == 2
