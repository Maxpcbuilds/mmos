"""Criterion: Multiple-organization membership and switching are secure."""

from .helpers import get_mongo_db_sync, register_account, https_client


def test_user_switches_between_own_orgs_but_not_with_foreign_membership_id():
    with https_client() as client:
        email, password, resp_a = register_account(client, "switch-orga")
        org_a_id = resp_a.json()["organization"]["id"]
        user_id = resp_a.json()["user"]["id"]

        # Creating a second business requires a verified email; mark it verified directly
        # since @example.com cannot receive the managed verification mail in this environment.
        db = get_mongo_db_sync()
        db.users.update_one({"id": user_id}, {"$set": {"email_verified": True}})

        # Create a second business owned by the SAME logged-in user.
        created = client.post("/organizations", json={
            "name": "TsCheck Biz switch-orgb", "business_type": "services",
        })
        assert created.status_code == 201, created.text
        org_b_id = created.json()["organization"]["id"]
        assert created.json()["organization"]["id"] == org_b_id

        memberships = client.get("/organizations")
        assert memberships.status_code == 200
        org_ids = {m["organization_id"] for m in memberships.json()}
        assert {org_a_id, org_b_id} <= org_ids
        membership_b = next(m for m in memberships.json() if m["organization_id"] == org_b_id)

        # Active org right now is B (create_org switches the session); confirm via /auth/me.
        me = client.get("/auth/me")
        assert me.json()["organization"]["id"] == org_b_id

        # Switch back to A using the verified membership id.
        switch = client.post("/organizations/switch", json={"membership_id": membership_b["id"]})
        assert switch.status_code == 200
        assert switch.json()["organization"]["id"] == org_b_id

        membership_a = next(m for m in memberships.json() if m["organization_id"] == org_a_id)
        switch_a = client.post("/organizations/switch", json={"membership_id": membership_a["id"]})
        assert switch_a.status_code == 200
        assert switch_a.json()["organization"]["id"] == org_a_id


def test_cannot_switch_using_another_users_membership_id():
    with https_client() as client_a, https_client() as client_b:
        _, _, resp_a = register_account(client_a, "switch-victim")
        org_a_id = resp_a.json()["organization"]["id"]
        register_account(client_b, "switch-attacker")

        db = get_mongo_db_sync()
        membership = db.memberships.find_one({"org_id": org_a_id})
        victim_membership_id = membership["id"]

        hijack = client_b.post("/organizations/switch", json={"membership_id": victim_membership_id})
        assert hijack.status_code == 404, hijack.text

        # Attacker's active org must remain unchanged (their own org), never A's data.
        me_b = client_b.get("/auth/me")
        assert me_b.json()["organization"]["id"] != org_a_id
