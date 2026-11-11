"""Criterion: Role-based access is enforced for Owner, Admin, Staff and Accountant.

Memberships for non-owner roles are seeded directly via Mongo (bypassing the invite/accept
flow, which needs a verified inviter email we can't deliver to @example.com in this test
environment) then the member's live session is repointed at the shared org — mirroring
exactly what /organizations/switch does server-side.
"""

import hashlib
import uuid

from .helpers import get_mongo_db_sync, register_account, https_client


def _seed_membership_and_switch(client, org_id: str, role: str) -> None:
    """Insert a membership for the already-logged-in `client`'s user into `org_id` with
    `role`, then point that user's current session at `org_id` (same effect as switching)."""
    db = get_mongo_db_sync()
    token_hash = hashlib.sha256(client.cookies["mx_session"].encode()).hexdigest()
    session_row = db.sessions.find_one({"token_hash": token_hash})
    user_id = session_row["user_id"]
    db.memberships.update_one(
        {"org_id": org_id, "user_id": user_id},
        {"$set": {"role": role}, "$setOnInsert": {"id": str(uuid.uuid4())}},
        upsert=True,
    )
    db.sessions.update_one({"token_hash": token_hash}, {"$set": {"org_id": org_id}})


def test_admin_manages_business_and_team_but_not_owner_actions():
    with https_client() as owner_client:
        _, _, owner_resp = register_account(owner_client, "rbac-owner-a")
        org_id = owner_resp.json()["organization"]["id"]

        with https_client() as admin_client:
            register_account(admin_client, "rbac-admin")
            _seed_membership_and_switch(admin_client, org_id, "admin")

            update = admin_client.put("/organization", json={
                "name": "TsCheck RBAC Biz", "city": "Pune", "address": "1 Rbac Rd", "state_code": "27",
            })
            assert update.status_code == 200, update.text

            members = admin_client.get("/organization/members")
            assert members.status_code == 200, members.text

            invite = admin_client.post("/organization/invitations", json={"email": "someone@example.com", "role": "admin"})
            assert invite.status_code == 403, invite.text


def test_staff_manages_customers_readonly_profile_no_team():
    with https_client() as owner_client:
        _, _, owner_resp = register_account(owner_client, "rbac-owner-b")
        org_id = owner_resp.json()["organization"]["id"]

        with https_client() as staff_client:
            register_account(staff_client, "rbac-staff")
            _seed_membership_and_switch(staff_client, org_id, "staff")

            listing = staff_client.get("/customers")
            assert listing.status_code == 200, listing.text

            create = staff_client.post("/customers", json={
                "name": "tscheck-rbac-staff-customer", "contact_person": "Staffer", "phone": "9876500001",
                "email": "staffcust@example.com", "state_code": "27",
            })
            assert create.status_code == 201, create.text

            profile_read = staff_client.get("/organization")
            assert profile_read.status_code == 200

            profile_write = staff_client.put("/organization", json={
                "name": "Hijacked", "city": "X", "address": "Y", "state_code": "27",
            })
            assert profile_write.status_code == 403, profile_write.text

            team = staff_client.get("/organization/members")
            assert team.status_code == 403, team.text


def test_accountant_readonly_profile_and_denied_customers():
    with https_client() as owner_client:
        _, _, owner_resp = register_account(owner_client, "rbac-owner-c")
        org_id = owner_resp.json()["organization"]["id"]

        with https_client() as acct_client:
            register_account(acct_client, "rbac-accountant")
            _seed_membership_and_switch(acct_client, org_id, "accountant")

            profile_read = acct_client.get("/organization")
            assert profile_read.status_code == 200

            profile_write = acct_client.put("/organization", json={
                "name": "Hijacked2", "city": "X", "address": "Y", "state_code": "27",
            })
            assert profile_write.status_code == 403, profile_write.text

            # Accountants are read-only on the customer list (needed to pick a customer
            # when creating an invoice) but cannot write customer records.
            customers = acct_client.get("/customers")
            assert customers.status_code == 200, customers.text

            customer_write = acct_client.post("/customers", json={
                "name": "tscheck-rbac-accountant-customer", "contact_person": "Acct", "phone": "9876500002",
                "email": "acctcust@example.com", "state_code": "27",
            })
            assert customer_write.status_code == 403, customer_write.text
