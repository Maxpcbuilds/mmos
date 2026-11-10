"""Criterion: standard login recovers from a stale/invalid mx_csrf cookie, CSRF enforcement
stays active for unprepared writes, and the resulting session is fully authenticated."""

import httpx

from .helpers import HTTPS_API_URL, https_client, register_account


def test_login_recovers_from_stale_invalid_csrf_cookie():
    """Simulate a browser that already has a stale/garbage mx_csrf cookie (e.g. from a
    previous deploy or expired token) attempting to login. The client must fetch a fresh
    CSRF token (GET /auth/csrf) and use it, not the stale cookie value, so login succeeds."""
    with https_client() as setup:
        email, password, registered = register_account(setup, "stale-csrf")
        assert registered.status_code == 201, registered.text

    client = httpx.Client(base_url=HTTPS_API_URL, timeout=20.0)
    try:
        # Inject a stale/invalid mx_csrf cookie BEFORE priming a real one.
        client.cookies.set("mx_csrf", "stale.invalid", domain=httpx.URL(HTTPS_API_URL).host)

        # Client (mirroring the shared frontend API client) fetches a fresh CSRF token
        # before the unsafe request.
        csrf_resp = client.get("/auth/csrf")
        assert csrf_resp.status_code == 200, csrf_resp.text
        fresh_token = client.cookies.get("mx_csrf")
        assert fresh_token and fresh_token != "stale.invalid"

        login_resp = client.post(
            "/auth/login",
            json={"email": email, "password": password},
            headers={"X-CSRF-Token": fresh_token},
        )
        assert login_resp.status_code == 200, login_resp.text
        assert "security token" not in login_resp.text.lower()

        me = client.get("/auth/session")
        assert me.status_code == 200, me.text
        body = me.json()
        assert body["me"]["user"]["email"] == email
        assert body["me"]["user"]["role"] == "owner"
        assert body["me"]["organization"]["name"] == "TsCheck Biz stale-csrf"
    finally:
        client.close()


def test_login_without_csrf_cookie_or_header_still_rejected():
    """CSRF enforcement must remain active: a login POST that omits the CSRF cookie/header
    entirely (not just stale) is rejected with 403 + a security-token detail."""
    client = httpx.Client(base_url=HTTPS_API_URL, timeout=20.0)
    try:
        resp = client.post(
            "/auth/login",
            json={"email": "nobody@example.com", "password": "not-a-real-credential"},
        )
        assert resp.status_code == 403, resp.text
        detail = resp.json().get("detail", "").lower()
        assert "security token" in detail or "csrf" in detail
    finally:
        client.close()
