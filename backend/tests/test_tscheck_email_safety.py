"""Criterion: Backend email safety guardrails stay enforced.

lib/email._assert_safe_email runs synchronously, in-process, before any outbound send — there
is no HTTP endpoint that exposes it directly (it only fires inside send_email, which calls a
real third-party mail provider). Importing the pure validation module (not the FastAPI `app`
object, no DB involved) is the only way to exercise all four guardrails deterministically.
"""

from pathlib import Path

import pytest
from dotenv import load_dotenv

# lib/email.py reads EMERGENT_EMAIL_KEY/EMAIL_FROM_NAME from os.environ at import time; the
# running server loads backend/.env itself (server.py), but a standalone pytest import of this
# pure-validation module needs the same .env loaded first.
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from lib.email import _assert_safe_email


def test_rejects_html_with_input_form():
    with pytest.raises(ValueError, match="forms or input"):
        _assert_safe_email("Subject", '<html><body><form><input type="text"></form></body></html>')


def test_rejects_credential_request_phrase():
    with pytest.raises(ValueError, match="credentials"):
        _assert_safe_email("Reminder", "<p>Please reply with your password to confirm.</p>")


def test_rejects_non_https_or_shortened_link():
    with pytest.raises(ValueError, match="https"):
        _assert_safe_email("Subject", '<a href="http://example.com/reset">Reset</a>')
    with pytest.raises(ValueError, match="Shortened"):
        _assert_safe_email("Subject", '<a href="https://bit.ly/abc123">Reset</a>')


def test_rejects_deceptive_anchor_text():
    with pytest.raises(ValueError, match="Anchor text"):
        _assert_safe_email("Subject", '<a href="https://evil-phish.example/reset">Click mybank.com to reset</a>')


def test_allows_safe_transactional_email():
    html = '<p>Hello. <a href="https://app.example.com/reset?token=abc">Reset your password</a></p>'
    _assert_safe_email("Reset your password", html)  # must not raise
