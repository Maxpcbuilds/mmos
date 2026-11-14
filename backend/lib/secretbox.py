"""Encrypts small secrets at rest (authenticator secrets) with Fernet (AES-128-CBC + HMAC-SHA256).

Three purposes, each with its own derived key, so one can never open another's secrets:
- admin (the default): MAXIMUMOS staff in the admin console. Key: ADMIN_MFA_KEY, else JWT_SECRET.
- user: business accounts' two-step sign-in (lib/user_mfa.py). Key: USER_MFA_KEY, else JWT_SECRET.
- whatsapp: each business's WhatsApp access token and number PIN (lib/whatsapp.py). Key: WHATSAPP_TOKEN_KEY, else JWT_SECRET.
Each key is stretched with HKDF and a purpose-specific label, so the database alone never reveals an
authenticator secret. Rotating a key means those people set up their authenticator again (an admin can reset it).
"""

import base64
import os

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

PURPOSE = b'maximumos admin mfa v1'
USER_PURPOSE = b'maximumos user mfa v1'
WHATSAPP_PURPOSE = b'maximumos whatsapp token v1'
_KEY_VARS = {PURPOSE: 'ADMIN_MFA_KEY', USER_PURPOSE: 'USER_MFA_KEY', WHATSAPP_PURPOSE: 'WHATSAPP_TOKEN_KEY'}


class SecretUnreadable(Exception):
    pass


def _fernet(env=os.environ, purpose: bytes = PURPOSE) -> Fernet:
    material = (env.get(_KEY_VARS[purpose]) or env.get('JWT_SECRET') or '').encode()
    if not material:  # HKDF stretches any secret; JWT_SECRET already protects every session
        raise RuntimeError(f'Set {_KEY_VARS[purpose]} (or JWT_SECRET) to protect stored secrets')
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=b'maximumos', info=purpose).derive(material)
    return Fernet(base64.urlsafe_b64encode(key))


def seal(plaintext: str, env=os.environ, *, purpose: bytes = PURPOSE) -> str:
    return _fernet(env, purpose).encrypt(plaintext.encode()).decode()


def open_sealed(token: str, env=os.environ, *, purpose: bytes = PURPOSE) -> str:
    try:
        return _fernet(env, purpose).decrypt(token.encode()).decode()
    except (InvalidToken, ValueError) as exc:
        raise SecretUnreadable('The stored secret could not be decrypted (key changed?)') from exc
