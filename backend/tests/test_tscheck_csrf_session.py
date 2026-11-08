"""Criterion: Session and CSRF protections are enforced."""

import httpx

from .helpers import HTTPS_API_URL, register_account, https_client


def test_private_call_without_session_rejected():
    with https_client() as anon:
        resp = anon.get("/customers")
        assert resp.status_code == 401, resp.text


def test_state_change_without_csrf_header_rejected():
    with https_client() as client:
        email, password, resp = register_account(client, "csrf-noheader")
        assert resp.status_code == 201

        # Same client (valid session), but send the state-changing request through a raw
        # httpx request that skips our auto-attached X-CSRF-Token header.
        raw = httpx.Client(base_url=HTTPS_API_URL, cookies=client.cookies, timeout=20.0)
        try:
            bad = raw.post("/customers", json={
                "name": "tscheck-nocsrf", "contact_person": "X", "phone": "9876543210",
                "email": "nocsrf@example.com", "state_code": "29",
            })
            assert bad.status_code == 403, bad.text
        finally:
            raw.close()


def test_valid_session_and_csrf_succeeds():
    with https_client() as client:
        email, password, resp = register_account(client, "csrf-ok")
        assert resp.status_code == 201

        ok = client.post("/customers", json={
            "name": "tscheck-withcsrf", "contact_person": "Yy", "phone": "9876543211",
            "email": "withcsrf@example.com", "state_code": "29",
        })
        assert ok.status_code == 201, ok.text


def test_session_cookie_is_httponly_not_exposed_to_js():
    with https_client() as client:
        email, password, resp = register_account(client, "csrf-httponly")
        assert resp.status_code == 201
        set_cookie_headers = resp.headers.get_list("set-cookie")
        session_cookie_line = next(h for h in set_cookie_headers if h.startswith("mx_session="))
        assert "httponly" in session_cookie_line.lower()
        csrf_cookie_line = next(h for h in set_cookie_headers if h.startswith("mx_csrf="))
        # CSRF cookie must stay readable by JS (double-submit pattern) so it must NOT be httponly.
        assert "httponly" not in csrf_cookie_line.lower()
