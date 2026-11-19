"""Account safety: leaked-password check, sign-up bot check, device names and the "New sign-in" email."""
import asyncio
import os
from datetime import datetime, timezone

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:1')
os.environ.setdefault('DB_NAME', 'unit')
os.environ.setdefault('JWT_SECRET', 'unit-test-secret-value')
os.environ.setdefault('EMERGENT_EMAIL_KEY', 'unit-test')
os.environ.setdefault('EMAIL_FROM_NAME', 'MAXIMUMOS')
os.environ.setdefault('PUBLIC_APP_URL', 'https://app.maximumos.in')

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402

from lib import devices, pwned, turnstile  # noqa: E402
from lib.email import _assert_safe_email  # noqa: E402


def test_leaked_password_answer_is_read_by_suffix_and_padding_counts_as_clean():
    answer = "0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n00D4F6E8FA6EECAD2A3AA415EEC418D38EC:2\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\nFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0\n"
    assert pwned.count_in_answer(answer, '1e4c9b93f3f0682250b6cf8331b7ee68fd8') == 3861493
    assert pwned.count_in_answer(answer, 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF') == 0  # padding row
    assert pwned.count_in_answer(answer, 'ABCDEF') == 0


def test_leaked_password_check_can_be_turned_off(monkeypatch):
    monkeypatch.setenv('PWNED_PASSWORD_CHECK', 'off')
    assert asyncio.run(pwned.times_leaked('Password123')) is None


def test_leaked_password_check_never_blocks_when_the_service_is_down(monkeypatch):
    import httpx

    class Down:
        def __init__(self, *a, **k): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def get(self, *a, **k): raise httpx.ConnectTimeout('slow')

    monkeypatch.setenv('PWNED_PASSWORD_CHECK', 'on')
    monkeypatch.setattr(pwned.httpx, 'AsyncClient', Down)
    assert asyncio.run(pwned.is_leaked('Some Long Pass 2026')) is False


def test_only_the_first_five_hash_characters_leave_the_server(monkeypatch):
    sent = {}

    class Fake:
        def __init__(self, *a, **k): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def get(self, url, headers):
            sent['url'], sent['headers'] = url, headers
            return type('R', (), {'text': '', 'raise_for_status': lambda self: None})()

    monkeypatch.setenv('PWNED_PASSWORD_CHECK', 'on')
    monkeypatch.setattr(pwned.httpx, 'AsyncClient', Fake)
    asyncio.run(pwned.times_leaked('Password123'))
    assert sent['url'] == pwned.RANGE_URL + 'B2E98'  # SHA-1 of Password123 starts B2E98
    assert sent['headers']['Add-Padding'] == 'true' and 'Password123' not in str(sent)


def test_bot_check_is_off_without_both_keys(monkeypatch):
    monkeypatch.delenv('TURNSTILE_SECRET_KEY', raising=False)
    monkeypatch.setenv('TURNSTILE_SITE_KEY', 'site')
    assert not turnstile.enabled()
    asyncio.run(turnstile.require_human(None, '1.2.3.4'))  # no error


def test_bot_check_refuses_a_missing_or_failed_token(monkeypatch):
    monkeypatch.setenv('TURNSTILE_SITE_KEY', 'site')
    monkeypatch.setenv('TURNSTILE_SECRET_KEY', 'secret')
    with pytest.raises(HTTPException) as missing:
        asyncio.run(turnstile.require_human(None, '1.2.3.4'))
    assert missing.value.status_code == 400

    class Answer:
        def __init__(self, body): self.body = body
        def raise_for_status(self): pass
        def json(self): return self.body

    def client(body):
        class Fake:
            def __init__(self, *a, **k): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *a): return False
            async def post(self, url, data): return Answer(body)
        return Fake

    monkeypatch.setattr(turnstile.httpx, 'AsyncClient', client({'success': False, 'error-codes': ['invalid-input-response']}))
    with pytest.raises(HTTPException):
        asyncio.run(turnstile.require_human('bad', '1.2.3.4'))
    monkeypatch.setattr(turnstile.httpx, 'AsyncClient', client({'success': True, 'action': 'signup'}))
    asyncio.run(turnstile.require_human('good', '1.2.3.4'))
    monkeypatch.setattr(turnstile.httpx, 'AsyncClient', client({'success': True, 'action': 'other-form'}))
    with pytest.raises(HTTPException):
        asyncio.run(turnstile.require_human('replayed-from-another-form', '1.2.3.4'))


@pytest.mark.parametrize('ua,expected', [
    ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Chrome on Windows'),
    ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 'Edge on Windows'),
    ('Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36', 'Samsung Internet on Android'),
    ('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 'Safari on iPhone'),
    ('Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:132.0) Gecko/20100101 Firefox/132.0', 'Firefox on Mac'),
    ('', 'Unknown browser'),
])
def test_device_names_people_recognise(ua, expected):
    assert devices.label(ua) == expected


def test_new_sign_in_email_passes_the_outgoing_email_checks():
    at = datetime(2026, 11, 19, 10, 12, tzinfo=timezone.utc)
    device = {'label': 'Chrome on Windows', 'ip': '49.37.12.8', 'new': True}
    html = devices.alert_html('MAXIMUMOS', 'Asha <b>', device, at, 'https://maximumos.in/reset-password?token=abc')
    _assert_safe_email('New sign-in to your MAXIMUMOS account', html)
    assert 'Chrome on Windows' in html and '49.37.12.8' in html and '19 Nov 2026, 3:42 pm IST' in html
    assert 'Asha &lt;b&gt;' in html  # names are escaped
    assert "This wasn't me" in html
    plain = devices.alert_html('MAXIMUMOS', 'Asha', device, at, None)
    _assert_safe_email('New sign-in', plain)
    assert 'Forgot password' in plain and 'href' not in plain


def test_device_recognition_remembers_and_flags_only_unknown_devices(monkeypatch):
    from mongomock_motor import AsyncMongoMockClient
    from starlette.requests import Request
    from starlette.responses import Response

    fake = AsyncMongoMockClient()['t']
    monkeypatch.setattr(devices, 'db', fake)
    chrome = 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36'

    def request(cookie: str | None, ua: str):
        headers = [(b'user-agent', ua.encode())] + ([(b'cookie', f'mx_device={cookie}'.encode())] if cookie else [])
        return Request({'type': 'http', 'headers': headers, 'method': 'POST', 'path': '/'})

    def cookie_of(response: Response) -> str:
        raw = next(v for k, v in response.raw_headers if k == b'set-cookie').decode()
        assert 'HttpOnly' in raw and 'Secure' in raw
        return raw.split(';')[0].split('=', 1)[1]

    async def run():
        await fake.users.insert_one({'id': 'u1'})
        user = {'id': 'u1'}
        first = Response()
        assert (await devices.recognise(request(None, chrome), first, user, '1.1.1.1'))['new'] is False  # first ever: remembered only
        laptop = cookie_of(first)
        assert (await devices.recognise(request(laptop, chrome), Response(), user, '2.2.2.2'))['new'] is False  # same browser
        assert (await devices.recognise(request(None, chrome), Response(), user, '2.2.2.2'))['new'] is False  # cookies cleared, same place
        phone = await devices.recognise(request(None, 'Mozilla/5.0 (Linux; Android 14) Chrome/122 Mobile Safari/537.36'), Response(), user, '9.9.9.9')
        assert phone == {'label': 'Chrome on Android', 'ip': '9.9.9.9', 'new': True}
        stored = (await fake.users.find_one({'id': 'u1'}))['known_devices']
        assert len(stored) == 3 and all(len(d['hash']) == 64 and laptop not in str(d) for d in stored)  # only hashes kept

    asyncio.run(run())
