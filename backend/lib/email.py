"""Transactional email — server-side templates only.

Sent through Resend from our own domain when RESEND_API_KEY and EMAIL_FROM_ADDRESS are set (the Cloudflare
deployment), otherwise through Emergent's managed email when EMERGENT_EMAIL_KEY is set (Emergent hosting).
With neither, sends fail with 503 and callers record the email as not delivered.
"""

import ipaddress
import logging
import os
import re
from html.parser import HTMLParser
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException

logger = logging.getLogger(__name__)

# Resend: EMAIL_FROM_ADDRESS (e.g. no-reply@maximumos.site) must be on a domain verified in Resend.
RESEND_URL = "https://api.resend.com/emails"
RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")
EMAIL_FROM_ADDRESS = os.environ.get("EMAIL_FROM_ADDRESS", "")
# Emergent managed email proxy (Emergent hosting only) — a constant so it survives deployment.
EMAIL_BASE_URL = "https://integrations.emergentagent.com"
EMAIL_KEY = os.environ.get("EMERGENT_EMAIL_KEY", "")
EMAIL_FROM_NAME = os.environ["EMAIL_FROM_NAME"]
EMAIL_REPLY_TO = os.environ.get("EMAIL_REPLY_TO")

# Provider answers that mean "out of quota or paused, try later" rather than "this email is wrong".
_PAUSED = frozenset({"insufficient_credits", "integration_disabled", "daily_limit_reached",  # Emergent
                     "rate_limit_exceeded", "daily_quota_exceeded", "monthly_quota_exceeded"})  # Resend


def provider() -> str:
    """Which service sends email: 'resend', 'emergent', or '' when none is set up."""
    if RESEND_API_KEY and EMAIL_FROM_ADDRESS:
        return "resend"
    if EMAIL_KEY:
        return "emergent"
    return ""

_SHORTENERS = ("bit.ly", "tinyurl.com", "t.co", "is.gd", "cutt.ly", "goo.gl", "rebrand.ly")
_CRED_ASK = ("reply with your password", "reply with the code", "send your password", "cvv",
             "send us your password", "enter your password below", "confirm your card number",
             "your full card number", "seed phrase", "recovery phrase", "verify your card",
             "social security number", "confirm your bank details")
_HOSTISH = re.compile(r"\b(?:https?://)?((?:[a-z0-9-]+\.)+[a-z]{2,})", re.I)


def _host_ok(host: str) -> bool:
    if not host or "xn--" in host:
        return False
    try:
        ipaddress.ip_address(host)
        return False
    except ValueError:
        pass
    return not any(host == s or host.endswith("." + s) for s in _SHORTENERS)


def _same_site(shown: str, real: str) -> bool:
    return shown == real or real.endswith("." + shown) or shown.endswith("." + real)


class _EmailScan(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags, self.urls, self.anchors = set(), [], []
        self._href, self._text = None, []

    def handle_starttag(self, tag, attrs):
        self.tags.add(tag.lower())
        self.urls += [v for k, v in attrs if k.lower() in ("href", "src") and v]
        if tag.lower() == "a":
            self._href = dict((k.lower(), v) for k, v in attrs).get("href")
            self._text = []

    def handle_data(self, data):
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag):
        if tag.lower() == "a" and self._href is not None:
            self.anchors.append((self._href, "".join(self._text)))
            self._href, self._text = None, []


def _assert_no_input_fields(scan: _EmailScan) -> None:
    if scan.tags & {"form", "input", "textarea", "select"}:
        raise ValueError("No forms or input fields in email (G2)")


def _assert_no_credential_requests(subject: str, html: str) -> None:
    body = f"{subject}\n{html}".lower()
    for p in _CRED_ASK:
        if p in body:
            raise ValueError(f"Email asks the recipient for credentials: {p!r} (G2)")


def _assert_safe_urls(scan: _EmailScan) -> None:
    for url in scan.urls:
        low = url.strip().lower()
        if low.startswith(("mailto:", "tel:", "cid:", "#")):
            continue
        if not low.startswith("https://"):
            raise ValueError(f"Email links/assets must be absolute https: {url!r} (G3)")
        host = urlparse(low).hostname or ""
        if not _host_ok(host) or urlparse(low).username is not None:
            raise ValueError(f"Shortened, numeric-host or credential-bearing URL: {url!r} (G3)")


def _assert_honest_anchor_text(scan: _EmailScan) -> None:
    for href, text in scan.anchors:
        real = urlparse(href.strip().lower()).hostname or ""
        if not real:
            continue
        for m in _HOSTISH.finditer(text):
            if not _same_site(m.group(1).lower(), real):
                raise ValueError(f"Anchor text {m.group(1)!r} != real link host {real!r} (G3)")


def _assert_safe_email(subject: str, html: str) -> None:
    scan = _EmailScan()
    scan.feed(html)
    _assert_no_input_fields(scan)
    _assert_no_credential_requests(subject, html)
    _assert_safe_urls(scan)
    _assert_honest_anchor_text(scan)


def sender_name(name: str | None) -> str:
    """Display name for the From header: no line breaks or address syntax, short."""
    cleaned = re.sub(r'[\r\n<>"@]+', ' ', name or '').strip()[:80]
    return cleaned or EMAIL_FROM_NAME


async def send_email(*, to: str, subject: str, html: str, from_name: str | None = None) -> str | None:
    _assert_safe_email(subject, html)
    name = sender_name(from_name)
    service = provider()
    if service == "resend":
        url, headers = RESEND_URL, {"Authorization": f"Bearer {RESEND_API_KEY}"}
        # Quoted so a business name with a comma ("Sharma & Sons, Chennai via MAXIMUMOS") stays one name.
        payload = {"from": f'"{name}" <{EMAIL_FROM_ADDRESS}>', "to": [to], "subject": subject, "html": html}
        if EMAIL_REPLY_TO:
            payload["reply_to"] = EMAIL_REPLY_TO
    elif service == "emergent":
        url, headers = f"{EMAIL_BASE_URL}/api/v1/email/send", {"X-Email-Key": EMAIL_KEY}
        payload = {"to": [to], "subject": subject, "html": html, "from_name": name}
        if EMAIL_REPLY_TO:
            payload["contact_email"] = EMAIL_REPLY_TO
    else:
        logger.warning("Email not sent: set RESEND_API_KEY and EMAIL_FROM_ADDRESS")
        raise HTTPException(status_code=503, detail="Email is not set up yet")
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(url, headers=headers, json=payload)
        resp.raise_for_status()
        return resp.json().get("id")
    except httpx.HTTPStatusError as e:
        try:
            body = e.response.json()
        except ValueError:
            body = None
        code = (body.get("code") or body.get("name") or "") if isinstance(body, dict) else ""
        if code in _PAUSED or e.response.status_code == 429:
            logger.warning("Email paused: %s (%s)", code, e.response.status_code)
            raise HTTPException(status_code=503, detail="Email is temporarily unavailable")
        logger.error("Email send failed: %s %s", e.response.status_code, e.response.text)
        raise HTTPException(status_code=502, detail="Failed to send email")
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Email send error: %s", e)
        raise HTTPException(status_code=500, detail="Failed to send email")
