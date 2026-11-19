"""Passkeys (lib/passkeys.py) against a software authenticator: adding, signing in, and every refusal that matters."""

import hashlib
import json
import os
import secrets
from datetime import datetime, timedelta, timezone

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:1')
os.environ.setdefault('DB_NAME', 'unit')
os.environ.setdefault('JWT_SECRET', 'unit-test-secret-value')
os.environ.setdefault('EMERGENT_EMAIL_KEY', 'unit-test')
os.environ.setdefault('EMAIL_FROM_NAME', 'MAXIMUMOS')
os.environ.setdefault('PUBLIC_APP_URL', 'https://app.maximumos.in')

import cbor2  # noqa: E402
import pytest  # noqa: E402
from cryptography.hazmat.primitives import hashes  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import ec  # noqa: E402
from fastapi import HTTPException  # noqa: E402
from mongomock_motor import AsyncMongoMockClient  # noqa: E402
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url as b64  # noqa: E402

from lib import passkeys  # noqa: E402
from lib.email import _assert_safe_email  # noqa: E402

SITE = 'https://maximumos.site'
GOOGLE = 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4'
CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
UP, UV, BE, BS, AT = 0x01, 0x04, 0x08, 0x10, 0x40


class Authenticator:
    """A passkey on a pretend phone: a P-256 key, like Android, iPhone and Windows Hello passkeys."""

    def __init__(self, aaguid: str = GOOGLE, synced: bool = True):
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.credential_id = secrets.token_bytes(16)
        self.aaguid = bytes.fromhex(aaguid.replace('-', ''))
        self.synced = synced
        self.count = 0
        self.handle = None

    def _cose(self) -> bytes:
        numbers = self.key.public_key().public_numbers()
        return cbor2.dumps({1: 2, 3: -7, -1: 1, -2: numbers.x.to_bytes(32, 'big'), -3: numbers.y.to_bytes(32, 'big')})

    def _flags(self, flags):
        return flags | ((BE | BS) if self.synced else 0)

    def create(self, options: dict, *, origin=SITE, rp=None, flags=UP | UV) -> dict:
        self.handle = options['user']['id']
        rp_hash = hashlib.sha256((rp or options['rp']['id']).encode()).digest()
        auth_data = (rp_hash + bytes([self._flags(flags) | AT]) + self.count.to_bytes(4, 'big') + self.aaguid
                     + len(self.credential_id).to_bytes(2, 'big') + self.credential_id + self._cose())
        client = json.dumps({'type': 'webauthn.create', 'challenge': options['challenge'], 'origin': origin, 'crossOrigin': False}).encode()
        return {'id': b64(self.credential_id), 'rawId': b64(self.credential_id), 'type': 'public-key', 'authenticatorAttachment': 'platform',
                'clientExtensionResults': {}, 'response': {'clientDataJSON': b64(client), 'transports': ['internal', 'hybrid'],
                                                           'attestationObject': b64(cbor2.dumps({'fmt': 'none', 'attStmt': {}, 'authData': auth_data}))}}

    def get(self, options: dict, *, origin=SITE, rp=None, flags=UP | UV, count=None, key=None, handle=None) -> dict:
        self.count = self.count + 1 if count is None else count
        rp_hash = hashlib.sha256((rp or options['rpId']).encode()).digest()
        auth_data = rp_hash + bytes([self._flags(flags)]) + self.count.to_bytes(4, 'big')
        client = json.dumps({'type': 'webauthn.get', 'challenge': options['challenge'], 'origin': origin, 'crossOrigin': False}).encode()
        signature = (key or self.key).sign(auth_data + hashlib.sha256(client).digest(), ec.ECDSA(hashes.SHA256()))
        return {'id': b64(self.credential_id), 'rawId': b64(self.credential_id), 'type': 'public-key', 'authenticatorAttachment': 'platform',
                'clientExtensionResults': {}, 'response': {'clientDataJSON': b64(client), 'authenticatorData': b64(auth_data),
                                                           'signature': b64(signature), 'userHandle': handle or self.handle}}


@pytest.fixture
async def mdb(monkeypatch):
    monkeypatch.setenv('PUBLIC_APP_URL', SITE)
    monkeypatch.delenv('WEBAUTHN_RP_ID', raising=False)
    monkeypatch.delenv('WEBAUTHN_ORIGINS', raising=False)
    fake = AsyncMongoMockClient(tz_aware=True)['unit_passkeys']
    monkeypatch.setattr(passkeys, 'db', fake)
    for uid, email in (('u1', 'asha@textiles.in'), ('u2', 'ravi@hardware.in')):
        await fake.users.insert_one({'id': uid, 'org_id': f'org-{uid}', 'email': email, 'name': email.split('@')[0].title(), 'token_version': 0})
    await fake.passkeys.create_index('credential_id', unique=True)
    return fake


async def _user(mdb, uid='u1'):
    return await mdb.users.find_one({'id': uid}, {'_id': 0})


async def _added(mdb, phone=None, uid='u1'):
    phone = phone or Authenticator()
    user = await _user(mdb, uid)
    row = await passkeys.add(user, phone.create(await passkeys.registration_options(user)), user_agent=CHROME_WINDOWS, ip='49.37.12.8')
    return phone, row


def test_passkeys_work_only_on_our_own_addresses(monkeypatch):
    monkeypatch.setenv('PUBLIC_APP_URL', SITE)
    monkeypatch.delenv('WEBAUTHN_RP_ID', raising=False)
    monkeypatch.setenv('WEBAUTHN_ORIGINS', 'https://www.maximumos.site, http://maximumos.site, https://maximumos.site.evil.in, https://evil.in, http://localhost:3001')
    assert passkeys.rp_id() == 'maximumos.site'
    assert passkeys.origins() == [SITE, 'https://www.maximumos.site']  # plain http, look-alikes and other sites are ignored
    monkeypatch.setenv('PUBLIC_APP_URL', 'https://localhost')
    monkeypatch.setenv('WEBAUTHN_ORIGINS', 'http://localhost:3001')
    assert passkeys.rp_id() == 'localhost' and passkeys.origins() == ['https://localhost', 'http://localhost:3001']


async def test_adding_asks_for_a_discoverable_passkey_that_checks_the_person(mdb):
    user = await _user(mdb)
    options = await passkeys.registration_options(user)
    assert options['rp'] == {'id': 'maximumos.site', 'name': 'MAXIMUMOS'}
    assert options['authenticatorSelection']['residentKey'] == 'required' and options['authenticatorSelection']['userVerification'] == 'required'
    assert options['attestation'] == 'none' and options['user']['name'] == 'asha@textiles.in'
    handle = base64url_to_bytes(options['user']['id'])
    assert len(handle) == 32 and b'u1' not in handle and b'asha' not in handle  # a random id, never our id or the email
    assert (await _user(mdb))['webauthn_handle'] == options['user']['id']
    again = await passkeys.registration_options(await _user(mdb))
    assert again['user']['id'] == options['user']['id'] and again['challenge'] != options['challenge']


async def test_add_then_sign_in(mdb):
    phone, row = await _added(mdb)
    assert row['name'] == 'Google Password Manager' and row['device'] == 'Chrome on Windows' and row['synced'] is True
    assert row['transports'] == ['internal', 'hybrid'] and row['created_ip'] == '49.37.12.8'
    listed = await passkeys.list_for('u1')
    assert [p['id'] for p in listed] == [row['id']] and 'public_key' not in listed[0]
    exclude = (await passkeys.registration_options(await _user(mdb)))['excludeCredentials']
    assert [c['id'] for c in exclude] == [row['credential_id']]  # the browser won't make a second one on the same device

    options = await passkeys.login_options('49.37.12.8')
    assert options['rpId'] == 'maximumos.site' and options['userVerification'] == 'required' and options.get('allowCredentials', []) == []
    user, used = await passkeys.sign_in(phone.get(options))
    assert user['id'] == 'u1' and used['id'] == row['id']
    saved = await mdb.passkeys.find_one({'id': row['id']})
    assert saved['sign_count'] == 1 and saved['last_used_at'] is not None


async def test_unknown_provider_is_named_after_the_browser(mdb):
    _, row = await _added(mdb, Authenticator(aaguid='00000000-0000-0000-0000-000000000000', synced=False))
    assert row['name'] == 'Chrome on Windows' and row['synced'] is False


async def test_each_challenge_works_once_and_only_for_five_minutes(mdb):
    phone = Authenticator()
    user = await _user(mdb)
    answer = phone.create(await passkeys.registration_options(user))
    await passkeys.add(user, answer, user_agent=CHROME_WINDOWS, ip='')
    with pytest.raises(HTTPException) as replay:
        await passkeys.add(user, answer, user_agent=CHROME_WINDOWS, ip='')
    assert replay.value.status_code == 400 and replay.value.detail == passkeys.EXPIRED

    options = await passkeys.login_options('')
    await mdb.webauthn_challenges.update_many({}, {'$set': {'expires_at': datetime.now(timezone.utc) - timedelta(seconds=1)}})
    with pytest.raises(HTTPException) as late:
        await passkeys.sign_in(phone.get(options))
    assert late.value.detail == passkeys.EXPIRED


async def test_a_challenge_for_adding_belongs_to_one_person(mdb):
    options = await passkeys.registration_options(await _user(mdb, 'u1'))
    with pytest.raises(HTTPException) as other:
        await passkeys.add(await _user(mdb, 'u2'), Authenticator().create(options), user_agent=CHROME_WINDOWS, ip='')
    assert other.value.detail == passkeys.EXPIRED and await mdb.passkeys.count_documents({}) == 0


@pytest.mark.parametrize('change', [{'origin': 'https://maximumos.site.evil.in'}, {'origin': 'http://maximumos.site'}, {'rp': 'evil.in'}, {'flags': UP}])
async def test_adding_refuses_other_sites_and_unchecked_people(mdb, change):
    user = await _user(mdb)
    answer = Authenticator().create(await passkeys.registration_options(user), **change)
    with pytest.raises(HTTPException) as refused:
        await passkeys.add(user, answer, user_agent=CHROME_WINDOWS, ip='')
    assert refused.value.status_code == 400 and refused.value.detail == passkeys.UNREADABLE
    assert await mdb.passkeys.count_documents({}) == 0


@pytest.mark.parametrize('change', [{'origin': 'https://maximumos-site.in'}, {'rp': 'evil.in'}, {'flags': UP}, {'key': ec.generate_private_key(ec.SECP256R1())}])
async def test_sign_in_refuses_phishing_sites_unchecked_people_and_wrong_keys(mdb, change):
    phone, _ = await _added(mdb)
    with pytest.raises(passkeys.PasskeyRefused) as refused:
        await passkeys.sign_in(phone.get(await passkeys.login_options(''), **change))
    assert refused.value.status_code == 401 and refused.value.user['id'] == 'u1' and refused.value.reason == 'Passkey check failed'


async def test_a_counter_going_backwards_means_a_copied_passkey(mdb):
    phone = Authenticator(synced=False)
    phone.count = 5
    _, row = await _added(mdb, phone)
    await passkeys.sign_in(phone.get(await passkeys.login_options(''), count=6))
    with pytest.raises(passkeys.PasskeyRefused) as copied:
        await passkeys.sign_in(phone.get(await passkeys.login_options(''), count=6))
    assert 'may have been copied' in copied.value.reason
    assert (await mdb.passkeys.find_one({'id': row['id']}))['sign_count'] == 6


async def test_unknown_passkeys_and_other_accounts_handles(mdb):
    stranger = Authenticator()
    stranger.handle = b64(b'x' * 32)
    with pytest.raises(HTTPException) as unknown:
        await passkeys.sign_in(stranger.get(await passkeys.login_options('')))
    assert unknown.value.status_code == 401 and unknown.value.detail == passkeys.UNKNOWN
    phone, _ = await _added(mdb)
    with pytest.raises(passkeys.PasskeyRefused) as mixed:
        await passkeys.sign_in(phone.get(await passkeys.login_options(''), handle=b64(b'y' * 32)))
    assert mixed.value.reason == 'Passkey belongs to a different account'


async def test_broken_answers_are_refused_cleanly(mdb):
    for broken in ({}, {'response': {'clientDataJSON': '!!'}}, {'response': {'clientDataJSON': b64(b'{"challenge": 5}')}}):
        with pytest.raises(HTTPException) as refused:
            await passkeys.sign_in(broken)
        assert refused.value.status_code == 400


async def test_at_most_ten_and_never_the_same_one_twice(mdb):
    phone, _ = await _added(mdb)
    with pytest.raises(HTTPException) as twice:
        await passkeys.add(await _user(mdb), phone.create(await passkeys.registration_options(await _user(mdb))), user_agent=CHROME_WINDOWS, ip='')
    assert twice.value.status_code == 409
    await mdb.passkeys.insert_many([{'id': f'p{i}', 'user_id': 'u1', 'credential_id': b64(secrets.token_bytes(16)), 'created_at': datetime.now(timezone.utc)}
                                    for i in range(9)])
    with pytest.raises(HTTPException) as full:
        await passkeys.registration_options(await _user(mdb))
    assert full.value.status_code == 409 and 'Remove one' in full.value.detail


async def test_remove_one_and_remove_all(mdb):
    _, first = await _added(mdb)
    await _added(mdb)
    await _added(mdb, uid='u2')
    assert (await passkeys.remove('u2', first['id'])) is None  # someone else's passkey: untouched
    assert (await passkeys.remove('u1', first['id']))['name'] == 'Google Password Manager'
    assert await passkeys.remove_all('u1') == 1
    assert await mdb.passkeys.count_documents({'user_id': 'u1'}) == 0 and await mdb.passkeys.count_documents({'user_id': 'u2'}) == 1


async def test_passkey_added_email_is_safe_and_says_what_happened(mdb):
    _, row = await _added(mdb)
    at = datetime(2026, 11, 19, 10, 12, tzinfo=timezone.utc)
    html = passkeys.added_email_html('MAXIMUMOS', 'Asha <b>', row, at, 'https://maximumos.site/reset-password?token=abc')
    _assert_safe_email('A passkey was added to your MAXIMUMOS account', html)
    assert 'Google Password Manager' in html and 'Chrome on Windows' in html and '49.37.12.8' in html and '19 Nov 2026, 3:42 pm IST' in html
    assert 'Asha &lt;b&gt;' in html and "This wasn't me" in html and 'removes every passkey' in html
    plain = passkeys.added_email_html('MAXIMUMOS', 'Asha', row, at, None)
    _assert_safe_email('A passkey was added', plain)
    assert 'Forgot password' in plain and 'href' not in plain
