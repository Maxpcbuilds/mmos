"""Criterion: Authenticated owners, admins and accountants can access tenant finance records,
while anonymous callers cannot (and staff, who is not finance-authorized, is rejected)."""

from .helpers import https_client, register_account
from .test_tscheck_rbac import _seed_membership_and_switch


def test_anonymous_caller_rejected():
    with https_client() as anon:
        resp = anon.get("/finance/summary")
        assert resp.status_code == 401, resp.text


def test_owner_admin_accountant_can_read_finance_staff_cannot():
    with https_client() as owner_client:
        _, _, owner_resp = register_account(owner_client, "fin-auth-owner")
        org_id = owner_resp.json()["organization"]["id"]

        owner_summary = owner_client.get("/finance/summary")
        assert owner_summary.status_code == 200, owner_summary.text
        owner_invoices = owner_client.get("/finance/invoices")
        assert owner_invoices.status_code == 200, owner_invoices.text

        with https_client() as admin_client:
            register_account(admin_client, "fin-auth-admin")
            _seed_membership_and_switch(admin_client, org_id, "admin")
            admin_summary = admin_client.get("/finance/summary")
            assert admin_summary.status_code == 200, admin_summary.text

        with https_client() as acct_client:
            register_account(acct_client, "fin-auth-accountant")
            _seed_membership_and_switch(acct_client, org_id, "accountant")
            acct_summary = acct_client.get("/finance/summary")
            assert acct_summary.status_code == 200, acct_summary.text
            acct_expenses = acct_client.get("/finance/expenses")
            assert acct_expenses.status_code == 200, acct_expenses.text

        with https_client() as staff_client:
            register_account(staff_client, "fin-auth-staff")
            _seed_membership_and_switch(staff_client, org_id, "staff")
            staff_summary = staff_client.get("/finance/summary")
            assert staff_summary.status_code == 403, staff_summary.text
