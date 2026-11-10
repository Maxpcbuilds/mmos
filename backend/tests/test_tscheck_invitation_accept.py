"""Criterion: Invitation acceptance has defined context on every return path.

Successful acceptance must return the joined organization; a duplicate-membership attempt
(unique index on memberships(org_id, user_id) raising DuplicateKeyError inside the accept
transaction) must come back as a clean 409 — never an unbound/undefined `context` or a 500.
"""

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse, parse_qs

from .helpers import get_mongo_db_sync, register_account, https_client


def _verify_email(user_id: str) -> None:
    get_mongo_db_sync().users.update_one({"id": user_id}, {"$set": {"email_verified": True}})


def test_invitation_accept_success_then_duplicate_membership_rejected_cleanly():
    db = get_mongo_db_sync()

    with https_client() as owner_client2:
        owner_email2, owner_password2, owner_resp2 = register_account(owner_client2, "invite-owner2")
        assert owner_resp2.status_code == 201
        org_id = owner_resp2.json()["organization"]["id"]
        owner_id2 = owner_resp2.json()["user"]["id"]
        _verify_email(owner_id2)

        with https_client() as invited_client2:
            invited_email2, invited_password2, invited_resp2 = register_account(invited_client2, "invite-member2")
            assert invited_resp2.status_code == 201
            invited_id2 = invited_resp2.json()["user"]["id"]
            _verify_email(invited_id2)

            invite_resp = owner_client2.post(
                "/organization/invitations", json={"email": invited_email2, "role": "staff"}
            )
            assert invite_resp.status_code == 201, invite_resp.text
            invitation_url = invite_resp.json()["invitation_url"]
            token = parse_qs(urlparse(invitation_url).query)["token"][0]

            accept_resp = invited_client2.post("/invitations/accept", json={"token": token})
            assert accept_resp.status_code == 200, accept_resp.text
            accepted_org = accept_resp.json()["organization"]
            assert accepted_org["id"] == org_id, accept_resp.text

            # Seed a second pending invitation row directly (bypassing the invite() endpoint's
            # own "already belongs" 409-on-create guard) to reach the DuplicateKeyError path
            # inside accept()'s transaction itself.
            dup_token = secrets.token_urlsafe(32)
            db.invitations.insert_one({
                "id": str(uuid.uuid4()),
                "org_id": org_id,
                "email": invited_email2,
                "role": "staff",
                "token_hash": hashlib.sha256(dup_token.encode()).hexdigest(),
                "inviter_id": owner_id2,
                "status": "pending",
                "expires_at": datetime.now(timezone.utc) + timedelta(days=1),
                "delivery": "accepted",
            })

            dup_accept_resp = invited_client2.post("/invitations/accept", json={"token": dup_token})
            assert dup_accept_resp.status_code == 409, dup_accept_resp.text
            assert "already belong" in dup_accept_resp.text.lower()
