"""Criterion: Finance summary reflects saved invoice payments and expenses.

Summary returns INR totals for billed, collected, outstanding, expenses, GST and net
cash based on the caller organization only.
"""

from datetime import date, timedelta

from .helpers import https_client, register_account

CUSTOMER_BODY = {
    "name": "tscheck-summary-customer",
    "contact_person": "Summary Tester",
    "phone": "9123456783",
    "email": "summary.fin@example.com",
    "state_code": "29",
    "segment": "lead",
}

TODAY = date.today()
ISSUE_DATE = TODAY.isoformat()
DUE_DATE = (TODAY + timedelta(days=30)).isoformat()
PAY_DATE = (TODAY + timedelta(days=5)).isoformat()
EXPENSE_DATE = (TODAY + timedelta(days=3)).isoformat()


def test_summary_reflects_sent_invoice_payment_and_expense():
    with https_client() as client:
        register_account(client, "fin-summary")
        baseline = client.get("/finance/summary")
        assert baseline.status_code == 200, baseline.text
        base = baseline.json()

        customer = client.post("/customers", json=CUSTOMER_BODY)
        assert customer.status_code == 201, customer.text
        invoice = client.post("/finance/invoices", json={
            "customer_id": customer.json()["id"],
            "issue_date": ISSUE_DATE,
            "due_date": DUE_DATE,
            "lines": [{"description": "tscheck summary line", "sac": "998361", "qty": 1, "rate_paise": 200000, "gst_rate": 18}],
        })
        assert invoice.status_code == 201, invoice.text
        invoice_json = invoice.json()
        total = invoice_json["total_paise"]

        # Draft invoices are excluded from billed/outstanding until sent.
        draft_summary = client.get("/finance/summary").json()
        assert draft_summary["billed_paise"] == base["billed_paise"]

        sent = client.patch(f"/finance/invoices/{invoice_json['id']}/status", json={"status": "sent"})
        assert sent.status_code == 200, sent.text

        half = total // 2
        payment = client.post(f"/finance/invoices/{invoice_json['id']}/payments", json={
            "amount_paise": half, "method": "upi", "received_on": PAY_DATE,
        })
        assert payment.status_code == 201, payment.text

        expense = client.post("/finance/expenses", json={
            "date": EXPENSE_DATE, "category": "Software", "vendor": "tscheck-summary-vendor",
            "amount_paise": 30000, "gst_paise": 5400, "method": "UPI",
        })
        assert expense.status_code == 201, expense.text

        after = client.get("/finance/summary")
        assert after.status_code == 200, after.text
        after_json = after.json()

        assert after_json["billed_paise"] == base["billed_paise"] + total
        assert after_json["collected_paise"] == base["collected_paise"] + half
        assert after_json["outstanding_paise"] == base["outstanding_paise"] + (total - half)
        assert after_json["expenses_paise"] == base["expenses_paise"] + 30000
        assert after_json["input_gst_paise"] == base["input_gst_paise"] + 5400
        assert after_json["net_cash_paise"] == after_json["collected_paise"] - after_json["expenses_paise"]
        assert after_json["currency"] == "INR"


def test_summary_is_scoped_to_caller_organization_only():
    with https_client() as owner_a:
        register_account(owner_a, "fin-summary-tenant-a")
        customer = owner_a.post("/customers", json=CUSTOMER_BODY)
        assert customer.status_code == 201, customer.text
        invoice = owner_a.post("/finance/invoices", json={
            "customer_id": customer.json()["id"],
            "issue_date": ISSUE_DATE,
            "due_date": DUE_DATE,
            "lines": [{"description": "tscheck isolation line", "sac": "998361", "qty": 1, "rate_paise": 500000, "gst_rate": 18}],
        })
        assert invoice.status_code == 201, invoice.text
        sent = owner_a.patch(f"/finance/invoices/{invoice.json()['id']}/status", json={"status": "sent"})
        assert sent.status_code == 200, sent.text
        total_a = invoice.json()["total_paise"]

    with https_client() as owner_b:
        register_account(owner_b, "fin-summary-tenant-b")
        summary_b = owner_b.get("/finance/summary")
        assert summary_b.status_code == 200
        assert summary_b.json()["billed_paise"] < total_a
