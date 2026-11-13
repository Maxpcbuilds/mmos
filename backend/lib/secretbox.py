"""Encrypts small secrets at rest (admins' authenticator secrets) with Fernet (AES-128-CBC + HMAC-SHA256).

Key: ADMIN_MFA_KEY when set (any long random string), otherwise derived from JWT_SECRET with HKDF and
a purpose-specific label, so the database alone never reveals an admin's authenticator secret.
Rotating the key means admins re-enrol their authenticator (a super admin can reset it).
"""

import base64
import os

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

PURPOSE = b'maximumos admin mfa v1'


class SecretUnreadable(Exception):
    pass


def _fernet(env=os.environ) -> Fernet:
    material = (env.get('ADMIN_MFA_KEY') or env.get('JWT_SECRET') or '').encode()
    if not material:  # HKDF stretches any secret; JWT_SECRET already protects every session
        raise RuntimeError('Set ADMIN_MFA_KEY (or JWT_SECRET) to protect admin authenticator secrets')
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=b'maximumos', info=PURPOSE).derive(material)
    return Fernet(base64.urlsafe_b64encode(key))


def seal(plaintext: str, env=os.environ) -> str:
    return _fernet(env).encrypt(plaintext.encode()).decode()


def open_sealed(token: str, env=os.environ) -> str:
    try:
        return _fernet(env).decrypt(token.encode()).decode()
    except (InvalidToken, ValueError) as exc:
        raise SecretUnreadable('The stored secret could not be decrypted (key changed?)') from exc
