"""Time-based one-time passwords (RFC 6238, the 6-digit codes in Google Authenticator / Microsoft
Authenticator / Authy) and single-use recovery codes. Pure and unit-tested against the RFC vectors.

A code is accepted for the current 30-second step and one step either side (clock drift), and a step
that was already used can never be used again (replay protection: callers store `last_step`).
"""

import base64
import hashlib
import hmac
import secrets
import struct
from urllib.parse import quote

STEP_SECONDS = 30
DIGITS = 6
DRIFT_STEPS = 1
RECOVERY_CODES = 8
_RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'  # no 0/o/1/l/i look-alikes


def new_secret() -> str:
    """160-bit secret, base32 without padding (what authenticator apps expect)."""
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip('=')


def _key(secret: str) -> bytes:
    cleaned = secret.replace(' ', '').upper()
    return base64.b32decode(cleaned + '=' * (-len(cleaned) % 8))


def code_at(secret: str, step: int, digits: int = DIGITS, digest=hashlib.sha1) -> str:
    mac = hmac.new(_key(secret), struct.pack('>Q', step), digest).digest()
    offset = mac[-1] & 0x0F
    value = struct.unpack('>I', mac[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(value % (10 ** digits)).zfill(digits)


def step_for(unix_seconds: float) -> int:
    return int(unix_seconds) // STEP_SECONDS


def verify(secret: str, code: str, unix_seconds: float, last_step: int | None = None) -> int | None:
    """The matching time step, or None. Steps at or before `last_step` are refused (already used)."""
    code = ''.join(ch for ch in (code or '') if ch.isdigit())
    if len(code) != DIGITS:
        return None
    now_step = step_for(unix_seconds)
    for step in range(now_step - DRIFT_STEPS, now_step + DRIFT_STEPS + 1):
        if last_step is not None and step <= last_step:
            continue
        if hmac.compare_digest(code_at(secret, step), code):
            return step
    return None


def otpauth_uri(secret: str, account: str, issuer: str = 'MAXIMUMOS Admin') -> str:
    label = quote(f'{issuer}:{account}')
    return f'otpauth://totp/{label}?secret={secret}&issuer={quote(issuer)}&algorithm=SHA1&digits={DIGITS}&period={STEP_SECONDS}'


def new_recovery_codes(count: int = RECOVERY_CODES) -> list[str]:
    codes = []
    for _ in range(count):
        raw = ''.join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(10))
        codes.append(f'{raw[:5]}-{raw[5:]}')
    return codes


def normalise_recovery(code: str) -> str:
    raw = ''.join(ch for ch in (code or '').lower() if ch in _RECOVERY_ALPHABET)
    return f'{raw[:5]}-{raw[5:]}' if len(raw) == 10 else ''


def hash_recovery(code: str) -> str:
    return hashlib.sha256(normalise_recovery(code).encode()).hexdigest()
