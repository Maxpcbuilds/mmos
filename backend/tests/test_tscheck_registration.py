"""Criterion: Real sign-up creates a business account."""

from .helpers import register_account, STRONG_PASSWORD, unique_email, https_client


def test_register_creates_account_and_sets_cookie():
    with https_client() as client:
        email, password, resp = register_account(client, "reg-happy")
        assert resp.status_code == 201, resp.text
        body = resp.json()
        assert body["user"]["email"] == email
        assert body["organization"]["name"] == "TsCheck Biz reg-happy"
        assert "org_id" not in body["user"]
        assert "org_id" not in body["organization"]
        assert "mx_session" in resp.cookies

        me = client.get("/auth/me")
        assert me.status_code == 200
        assert me.json()["user"]["email"] == email


def test_register_duplicate_email_rejected():
    with https_client() as client:
        email, password, resp = register_account(client, "reg-dup")
        assert resp.status_code == 201

        dup_resp = client.post(
            "/auth/register",
            json={
                "business_name": "Another Biz",
                "owner_name": "Another Owner",
                "business_type": "services",
                "email": email,
                "password": STRONG_PASSWORD,
                "confirm_password": STRONG_PASSWORD,
                "terms": True,
            },
        )
        assert dup_resp.status_code in (400, 409), dup_resp.text
        assert "already exists" in dup_resp.text.lower()


def test_register_weak_password_rejected():
    with https_client() as client:
        email = unique_email("reg-weak")
        resp = client.post(
            "/auth/register",
            json={
                "business_name": "Weak Pw Biz",
                "owner_name": "Weak Owner",
                "business_type": "services",
                "email": email,
                "password": "weak",
                "confirm_password": "weak",
                "terms": True,
            },
        )
        assert resp.status_code == 422, resp.text
