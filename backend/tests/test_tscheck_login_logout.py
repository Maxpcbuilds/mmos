"""Criterion: Login / logout / route guard (API-level: wrong password, lockout-safe, logout)."""

from .helpers import register_account, https_client


def test_login_wrong_password_then_correct():
    with https_client() as client:
        email, password, resp = register_account(client, "login-flow")
        assert resp.status_code == 201

    with https_client() as anon:
        bad = anon.post("/auth/login", json={"email": email, "password": "WrongPassword1"})
        assert bad.status_code == 401, bad.text
        assert "incorrect" in bad.text.lower()

        good = anon.post("/auth/login", json={"email": email, "password": password})
        assert good.status_code == 200, good.text
        assert "mx_session" in good.cookies

        me = anon.get("/auth/me")
        assert me.status_code == 200
        assert me.json()["user"]["email"] == email


def test_logout_invalidates_session():
    with https_client() as client:
        email, password, resp = register_account(client, "logout-flow")
        assert resp.status_code == 201

        out = client.post("/auth/logout")
        assert out.status_code == 200

        me = client.get("/auth/me")
        assert me.status_code == 401


def test_unauthenticated_me_is_401():
    with https_client() as anon:
        resp = anon.get("/auth/me")
        assert resp.status_code == 401
