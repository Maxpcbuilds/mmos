"""Knowing a person's devices: "New sign-in" emails and the signed-in devices list (Settings → Security).

Each browser gets a random, long-lived device cookie (mx_device, HttpOnly). We keep only its SHA-256 on the user,
with a readable label ("Chrome on Windows"), the last address and when it was last used: at most 20 devices.

A sign-in counts as a new device when the browser's cookie is unknown AND no known device has the same label and
address (so clearing cookies at home doesn't trigger an email every time). The person's very first sign-in (or
the first since this feature arrived) only records the device. A new device sends one email with the device,
address and time, and a "This wasn't me" button: a single-use link (24 hours) to choose a new password, which
signs out every device and removes every passkey (lib/passkeys.py uses the same email layout).
"""

import re
import secrets
from datetime import datetime, timezone
from html import escape
from zoneinfo import ZoneInfo

from fastapi import Request, Response

from lib.db import db
from lib.security import _cookie, digest

DEVICE_COOKIE = 'mx_device'
DEVICE_DAYS = 400  # the longest browsers keep a cookie
MAX_DEVICES = 20
_COOKIE_RE = re.compile(r'^[A-Za-z0-9_-]{32,64}$')
IST = ZoneInfo('Asia/Kolkata')

_BROWSERS = (  # order matters: Edge, Opera and Samsung also say "Chrome"; Chrome also says "Safari"
    ('Edg/', 'Edge'), ('EdgA/', 'Edge'), ('EdgiOS/', 'Edge'), ('OPR/', 'Opera'), ('SamsungBrowser/', 'Samsung Internet'),
    ('UCBrowser/', 'UC Browser'), ('Firefox/', 'Firefox'), ('FxiOS/', 'Firefox'), ('CriOS/', 'Chrome'), ('Chrome/', 'Chrome'),
    ('Safari/', 'Safari'),
)
_SYSTEMS = (
    ('iPhone', 'iPhone'), ('iPad', 'iPad'), ('Android', 'Android'), ('CrOS', 'ChromeOS'), ('Windows', 'Windows'),
    ('Macintosh', 'Mac'), ('Mac OS X', 'Mac'), ('Linux', 'Linux'),
)


def label(user_agent: str) -> str:
    """'Chrome on Windows', 'Safari on iPhone' … or 'Unknown browser'."""
    ua = user_agent or ''
    browser = next((name for mark, name in _BROWSERS if mark in ua), '')
    system = next((name for mark, name in _SYSTEMS if mark in ua), '')
    if browser and system:
        return f'{browser} on {system}'
    return browser or (f'Browser on {system}' if system else 'Unknown browser')


def _device_cookie(request: Request) -> str | None:
    value = request.cookies.get(DEVICE_COOKIE, '')
    return value if _COOKIE_RE.match(value) else None


async def recognise(request: Request, response: Response, user: dict, ip: str) -> dict:
    """Records this browser on the user and refreshes its cookie. Returns {'label', 'ip', 'new'}."""
    cookie = _device_cookie(request) or secrets.token_urlsafe(32)
    _cookie(response, DEVICE_COOKIE, cookie, DEVICE_DAYS * 86400, True)
    device_hash, name = digest(cookie), label(request.headers.get('user-agent', ''))
    fresh = await db.users.find_one({'id': user['id']}, {'_id': 0, 'known_devices': 1}) or {}
    known = fresh.get('known_devices') or []
    seen = any(d.get('hash') == device_hash for d in known) or any(d.get('label') == name and d.get('ip') == ip for d in known)
    now = datetime.now(timezone.utc)
    entry = {'hash': device_hash, 'label': name, 'ip': ip, 'last_seen': now}
    first_seen = next((d.get('first_seen') for d in known if d.get('hash') == device_hash), None) or now
    devices = [d for d in known if d.get('hash') != device_hash] + [{**entry, 'first_seen': first_seen}]
    await db.users.update_one({'id': user['id']}, {'$set': {'known_devices': devices[-MAX_DEVICES:]}})
    return {'label': name, 'ip': ip, 'new': bool(known) and not seen}


def when_text(at: datetime) -> str:
    local = at.astimezone(IST)
    return f"{local.day} {local:%b %Y}, {local.hour % 12 or 12}:{local:%M} {'am' if local.hour < 12 else 'pm'} IST"


def account_alert_html(brand: str, name: str, intro: str, rows: tuple, secure_link: str | None, without_link: str) -> str:
    """An account security email (new sign-in, passkey added). Plain table layout like the other account emails (routers/auth.py).
    `intro` is HTML; row values and `without_link` are escaped here."""
    table = ''.join(
        f'<tr><td style="padding:4px 16px 4px 0;color:#475569">{escape(k)}</td><td style="padding:4px 0;font-weight:bold">{escape(v)}</td></tr>'
        for k, v in rows
    )
    button = (
        f'<p style="margin:20px 0 8px"><a href="{escape(secure_link)}" style="display:inline-block;background:#dc2626;color:#ffffff;'
        "padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold\">This wasn't me: secure my account</a></p>"
        '<p style="font-size:13px;color:#475569">The button lets you choose a new password. That signs out every device and removes '
        'every passkey from your account. The link works once and expires in 24 hours.</p>'
    ) if secure_link else f'<p style="font-size:13px;color:#475569">{escape(without_link)}</p>'
    return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:24px;font-family:Arial,sans-serif;color:#0f172a">'
        f'<p style="font-size:18px;font-weight:bold;margin:0 0 16px">{escape(brand)}</p>'
        f'<p style="font-size:15px">Hi {escape(name)},</p>'
        f'<p>{intro}</p>'
        f'<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:12px 0">{table}</table>'
        "<p>If this was you, you don't need to do anything.</p>"
        f'{button}'
        f'<p style="font-size:12px;color:#94a3b8">Sent by {escape(brand)} to keep your account safe. We never ask for your password or card details by email.</p>'
        '</td></tr></table>'
    )


def alert_html(brand: str, name: str, device: dict, at: datetime, secure_link: str | None) -> str:
    """The "New sign-in" email."""
    return account_alert_html(
        brand, name, f"Your {escape(brand)} account was just signed in to from a device we haven't seen before.",
        (('Device', device['label']), ('Address', device['ip'] or 'Unknown'), ('When', when_text(at))), secure_link,
        "If this wasn't you, use \"Forgot password\" on the sign-in page to choose a new password. That signs out every device.")
