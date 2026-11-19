"""Passkeys: signing in with a fingerprint, face or screen lock instead of a password (WebAuthn), for business accounts.

How it works: when someone adds a passkey (Settings → Security), their device, or their Google, Apple or Microsoft account,
makes a key pair just for MAXIMUMOS. We keep only the public key. To sign in, the browser asks the device to sign a
one-time challenge with the private key, which never leaves the device. The browser itself checks the web address, so
a passkey only works on our real site: a look-alike phishing page can't use it, and there is no password to steal.

Rules (strict on purpose):
- Every passkey must check the person (fingerprint, face, PIN or screen lock): userVerification "required". A passkey
  sign-in is therefore two factors in one (the device and the person), so it doesn't also ask for the 6-digit code.
- Discoverable passkeys only: the sign-in page never asks for an email first, so it can't reveal who has an account.
- Challenges are 32 random bytes, used once, valid for 5 minutes, stored hashed (webauthn_challenges). A challenge
  for adding a passkey belongs to the person who asked for it.
- When a device reports a signature counter and it goes backwards, the passkey may have been copied: refused and logged.
- Adding one needs the password and emails the person, with a "This wasn't me" link. A new password chosen from that
  link (kind 'secure') removes every passkey and signs out every device. Removing one also needs the password.
- At most 10 per person. Verification is done by py_webauthn (Duo Labs); we never write our own signature checks.

Settings: the relying party is the host of PUBLIC_APP_URL (WEBAUTHN_RP_ID overrides it, e.g. to the parent domain).
WEBAUTHN_ORIGINS adds other addresses the app is served from (comma-separated); each must be https and on that domain,
except http://localhost for local testing.
"""

import json
import logging
import os
import secrets
from datetime import datetime, timedelta, timezone
from html import escape
from urllib.parse import urlsplit

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError
from webauthn import generate_authentication_options, generate_registration_options, options_to_json, verify_authentication_response, verify_registration_response
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AttestationConveyancePreference, AuthenticatorSelectionCriteria, AuthenticatorTransport, PublicKeyCredentialDescriptor,
    ResidentKeyRequirement, UserVerificationRequirement,
)

from lib import devices
from lib.db import db
from lib.http_security import public_origin
from lib.security import digest

logger = logging.getLogger(__name__)

RP_NAME = 'MAXIMUMOS'
MAX_PASSKEYS = 10
CHALLENGE_TTL = timedelta(minutes=5)
TIMEOUT_MS = 5 * 60 * 1000
MAX_CREDENTIAL_ID = 1400  # base64url of the 1023-byte maximum in the WebAuthn spec

EXPIRED = 'This passkey request expired. Please try again.'
UNREADABLE = "Your passkey couldn't be checked. Please try again, or sign in with your password."
UNKNOWN = "This passkey isn't saved to a MAXIMUMOS account. Sign in with your password, then add a passkey in Settings → Security."

# Names of the common passkey providers, by the AAGUID their passkeys carry
# (github.com/passkeydeveloper/passkey-authenticator-aaguids, checked 19 Nov 2026). Others are named after the browser.
PROVIDERS = {
    'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
    'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'Apple Passwords',
    'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'iCloud Keychain (Managed)',
    '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
    '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
    '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
    'd3452668-01fd-4c12-926c-83a4204853aa': 'Microsoft Password Manager',
    'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome on Mac',
    '771b48fd-d3d4-4f74-9232-fc157ab0507a': 'Edge on Mac',
    '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
    'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
    'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
    '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
    'b84e4048-15dc-4dd0-8640-f4f60813c8af': 'NordPass',
    '50726f74-6f6e-5061-7373-50726f746f6e': 'Proton Pass',
    '0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6': 'Keeper',
    'b78a0a55-6ef8-d246-a042-ba0f6d55050c': 'LastPass',
    'f3809540-7f14-49c1-a8b3-8f813b225541': 'Enpass',
}
_TRANSPORTS = {t.value for t in AuthenticatorTransport}


def now() -> datetime:
    return datetime.now(timezone.utc)


# ---------- where passkeys work ----------

def rp_id() -> str:
    return (os.environ.get('WEBAUTHN_RP_ID') or '').strip().lower() or (urlsplit(public_origin()).hostname or '')


def origins() -> list[str]:
    """The exact web addresses a passkey may be used from: the app's own address plus WEBAUTHN_ORIGINS."""
    rp, allowed = rp_id(), []
    for origin in [public_origin(), *(o.strip().rstrip('/') for o in (os.environ.get('WEBAUTHN_ORIGINS') or '').split(','))]:
        if not origin:
            continue
        parts = urlsplit(origin)
        host = (parts.hostname or '').lower()
        secure = parts.scheme == 'https' or (parts.scheme == 'http' and host == 'localhost')
        if secure and not parts.path and not parts.query and (host == rp or host.endswith('.' + rp)):
            allowed.append(f'{parts.scheme}://{parts.netloc.lower()}')
        else:
            logger.warning('Passkeys: ignored %r in WEBAUTHN_ORIGINS (it must be https and on %s)', origin, rp)
    return list(dict.fromkeys(allowed))


# ---------- one-time challenges ----------

async def _new_challenge(purpose: str, user_id: str | None = None, ip: str = '') -> bytes:
    challenge = secrets.token_bytes(32)
    await db.webauthn_challenges.insert_one({'challenge_hash': digest(bytes_to_base64url(challenge)), 'purpose': purpose, 'user_id': user_id,
                                             'ip': ip[:64], 'created_at': now(), 'expires_at': now() + CHALLENGE_TTL})
    return challenge


def _signed_challenge(credential: dict) -> str:
    """The challenge the browser signed, read from clientDataJSON. The library checks it again with everything else."""
    try:
        value = json.loads(base64url_to_bytes(credential['response']['clientDataJSON']))['challenge']
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(400, UNREADABLE) from exc
    if not isinstance(value, str) or not 16 <= len(value) <= 200:
        raise HTTPException(400, UNREADABLE)
    return value


async def _take_challenge(credential: dict, purpose: str, user_id: str | None = None) -> bytes:
    value = _signed_challenge(credential)
    query = {'challenge_hash': digest(value), 'purpose': purpose, 'expires_at': {'$gt': now()}}
    if purpose == 'register':
        query['user_id'] = user_id
    if not await db.webauthn_challenges.find_one_and_delete(query):
        raise HTTPException(400, EXPIRED)
    return base64url_to_bytes(value)


# ---------- adding a passkey ----------

async def _user_handle(user: dict) -> bytes:
    """A random id for this person inside their passkeys: never the email or our own user id."""
    if not user.get('webauthn_handle'):
        await db.users.update_one({'id': user['id'], 'webauthn_handle': None}, {'$set': {'webauthn_handle': bytes_to_base64url(secrets.token_bytes(32))}})
        user = await db.users.find_one({'id': user['id']}, {'_id': 0, 'webauthn_handle': 1}) or {}
    return base64url_to_bytes(user['webauthn_handle'])


def _descriptor(row: dict) -> PublicKeyCredentialDescriptor:
    transports = [AuthenticatorTransport(t) for t in row.get('transports') or [] if t in _TRANSPORTS]
    return PublicKeyCredentialDescriptor(id=base64url_to_bytes(row['credential_id']), transports=transports or None)


async def registration_options(user: dict) -> dict:
    existing = await db.passkeys.find({'user_id': user['id']}, {'_id': 0, 'credential_id': 1, 'transports': 1}).to_list(MAX_PASSKEYS + 1)
    if len(existing) >= MAX_PASSKEYS:
        raise HTTPException(409, f'You already have {MAX_PASSKEYS} passkeys. Remove one you no longer use, then add the new one.')
    options = generate_registration_options(
        rp_id=rp_id(), rp_name=RP_NAME, user_id=await _user_handle(user), user_name=user['email'], user_display_name=user['name'],
        challenge=await _new_challenge('register', user['id']), timeout=TIMEOUT_MS, attestation=AttestationConveyancePreference.NONE,
        authenticator_selection=AuthenticatorSelectionCriteria(resident_key=ResidentKeyRequirement.REQUIRED, require_resident_key=True,
                                                               user_verification=UserVerificationRequirement.REQUIRED),
        exclude_credentials=[_descriptor(row) for row in existing],  # the browser says so if this device already has one
    )
    return json.loads(options_to_json(options))


def provider_name(aaguid: str) -> str | None:
    return PROVIDERS.get((aaguid or '').lower())


async def add(user: dict, credential: dict, *, user_agent: str, ip: str) -> dict:
    """Checks the browser's answer to registration_options and saves the passkey. Returns the saved row."""
    expected = await _take_challenge(credential, 'register', user['id'])
    try:
        verified = verify_registration_response(credential=credential, expected_challenge=expected, expected_rp_id=rp_id(),
                                                expected_origin=origins(), require_user_verification=True)
    except (WebAuthnException, ValueError, TypeError, KeyError) as exc:
        logger.info('Passkey not added: %s', exc)
        raise HTTPException(400, UNREADABLE) from exc
    if await db.passkeys.count_documents({'user_id': user['id']}) >= MAX_PASSKEYS:
        raise HTTPException(409, f'You already have {MAX_PASSKEYS} passkeys. Remove one you no longer use, then add the new one.')
    transports = credential.get('response', {}).get('transports')
    row = {
        'id': secrets.token_urlsafe(12), 'user_id': user['id'], 'credential_id': bytes_to_base64url(verified.credential_id),
        'public_key': bytes_to_base64url(verified.credential_public_key), 'sign_count': verified.sign_count, 'aaguid': verified.aaguid,
        'name': provider_name(verified.aaguid) or devices.label(user_agent), 'device': devices.label(user_agent),
        'transports': [t for t in transports if t in _TRANSPORTS][:8] if isinstance(transports, list) else [],
        'synced': verified.credential_backed_up, 'created_at': now(), 'created_ip': ip[:64], 'last_used_at': None,
    }
    try:
        await db.passkeys.insert_one(row)
    except DuplicateKeyError as exc:
        raise HTTPException(409, 'This passkey is already saved to your account.') from exc
    row.pop('_id', None)
    return row


# ---------- signing in ----------

async def login_options(ip: str) -> dict:
    options = generate_authentication_options(rp_id=rp_id(), challenge=await _new_challenge('login', ip=ip), timeout=TIMEOUT_MS,
                                              user_verification=UserVerificationRequirement.REQUIRED)
    return json.loads(options_to_json(options))


class PasskeyRefused(HTTPException):
    """A passkey that belongs to an account but failed the check: the router records it in that business's activity."""

    def __init__(self, user: dict, reason: str):
        super().__init__(401, UNREADABLE)
        self.user, self.reason = user, reason


async def sign_in(credential: dict) -> tuple[dict, dict]:
    """Checks the browser's answer to login_options. Returns (user, passkey); the router then makes the session."""
    expected = await _take_challenge(credential, 'login')
    credential_id = credential.get('id')
    if not isinstance(credential_id, str) or not 16 <= len(credential_id) <= MAX_CREDENTIAL_ID:
        raise HTTPException(400, UNREADABLE)
    passkey = await db.passkeys.find_one({'credential_id': credential_id}, {'_id': 0})
    user = await db.users.find_one({'id': passkey['user_id']}, {'_id': 0}) if passkey else None
    if not passkey or not user:
        raise HTTPException(401, UNKNOWN)
    handle = (credential.get('response') or {}).get('userHandle')
    if handle and handle != user.get('webauthn_handle'):
        raise PasskeyRefused(user, 'Passkey belongs to a different account')
    try:
        verified = verify_authentication_response(
            credential=credential, expected_challenge=expected, expected_rp_id=rp_id(), expected_origin=origins(),
            credential_public_key=base64url_to_bytes(passkey['public_key']), credential_current_sign_count=passkey['sign_count'],
            require_user_verification=True)
    except (WebAuthnException, ValueError, TypeError, KeyError) as exc:
        copied = 'sign count' in str(exc).lower()
        logger.info('Passkey sign-in refused: %s', exc)
        raise PasskeyRefused(user, f'Passkey "{passkey["name"]}" may have been copied: its counter went backwards' if copied
                             else 'Passkey check failed') from exc
    match = {'id': passkey['id']}
    if verified.new_sign_count:
        match['sign_count'] = passkey['sign_count']  # two sign-ins racing with one counter value: only one wins
    updated = await db.passkeys.update_one(match, {'$set': {'sign_count': verified.new_sign_count, 'last_used_at': now(),
                                                            'synced': verified.credential_backed_up}})
    if not updated.matched_count:
        raise PasskeyRefused(user, 'Passkey was used twice at the same moment')
    return user, passkey


# ---------- the list in Settings, removing ----------

async def list_for(user_id: str) -> list[dict]:
    return await db.passkeys.find({'user_id': user_id}, {'_id': 0, 'public_key': 0}).sort('created_at', 1).to_list(MAX_PASSKEYS + 5)


async def remove(user_id: str, passkey_id: str) -> dict | None:
    return await db.passkeys.find_one_and_delete({'id': passkey_id, 'user_id': user_id}, {'_id': 0, 'name': 1})


async def remove_all(user_id: str, session=None) -> int:
    return (await db.passkeys.delete_many({'user_id': user_id}, session=session)).deleted_count


def added_email_html(brand: str, name: str, passkey: dict, at: datetime, secure_link: str | None) -> str:
    """'A passkey was added' email: same layout as the new sign-in alert (lib/devices.py)."""
    rows = (('Passkey', passkey['name']), ('Added from', passkey['device']), ('Address', passkey['created_ip'] or 'Unknown'), ('When', devices.when_text(at)))
    return devices.account_alert_html(
        brand, name, f'A passkey was just added to your {escape(brand)} account. It can sign in without your password.', rows, secure_link,
        "If this wasn't you, someone else has your password. Use \"Forgot password\" on the sign-in page to choose a new one, then remove the passkey in Settings → Security.")
