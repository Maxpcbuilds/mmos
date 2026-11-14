"""Two-step sign-in for business accounts (lib/user_mfa.py): setup, codes, replay, recovery codes, sealing."""

import os
import time

import pytest
from fastapi import HTTPException

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:1')
os.environ.setdefault('DB_NAME', 'unit')
os.environ.setdefault('JWT_SECRET', 'unit-test-secret-value')

from mongomock_motor import AsyncMongoMockClient  # noqa: E402

from lib import secretbox, security, totp, user_mfa  # noqa: E402


@pytest.fixture
async def mdb(monkeypatch):
    fake = AsyncMongoMockClient(tz_aware=True)['unit_mfa']
    monkeypatch.setattr(user_mfa, 'db', fake)
    monkeypatch.setattr(security, 'db', fake)  # rate limits
    await fake.users.insert_one({'id': 'u1', 'email': 'owner@shop.in', 'token_version': 0})
    return fake


async def _user(mdb):
    return await mdb.users.find_one({'id': 'u1'}, {'_id': 0})


async def _enable(mdb):
    setup = await user_mfa.begin_setup(await _user(mdb))
    codes = await user_mfa.confirm_setup(await _user(mdb), totp.code_at(setup['secret'], totp.step_for(time.time())))
    return setup['secret'], codes


def test_user_and_admin_secrets_use_separate_keys():
    env = {'JWT_SECRET': 'x' * 40}
    sealed = secretbox.seal('ABC', env, purpose=secretbox.USER_PURPOSE)
    assert secretbox.open_sealed(sealed, env, purpose=secretbox.USER_PURPOSE) == 'ABC'
    with pytest.raises(secretbox.SecretUnreadable):
        secretbox.open_sealed(sealed, env)  # the admin key can't open a business account's secret
    assert secretbox.open_sealed(secretbox.seal('Q', {'USER_MFA_KEY': 'k' * 32}, purpose=secretbox.USER_PURPOSE),
                                 {'USER_MFA_KEY': 'k' * 32, 'JWT_SECRET': 'other'}, purpose=secretbox.USER_PURPOSE) == 'Q'


async def test_setup_keeps_nothing_until_a_code_confirms_it(mdb):
    setup = await user_mfa.begin_setup(await _user(mdb))
    assert setup['otpauth_uri'].startswith('otpauth://totp/MAXIMUMOS%3Aowner%40shop.in?') and 'issuer=MAXIMUMOS' in setup['otpauth_uri']
    row = await _user(mdb)
    assert not row.get('mfa_enabled') and setup['secret'] not in row['mfa_pending_secret']  # sealed, not plain
    with pytest.raises(HTTPException) as wrong:
        await user_mfa.confirm_setup(row, '000000')
    assert wrong.value.status_code == 400 and not (await _user(mdb)).get('mfa_enabled')


async def test_turning_on_gives_eight_single_use_recovery_codes(mdb):
    secret, codes = await _enable(mdb)
    row = await _user(mdb)
    assert row['mfa_enabled'] and len(codes) == 8 and row['mfa_pending_secret'] is None
    assert user_mfa.status(row) == {'enabled': True, 'enabled_at': row['mfa_enabled_at'], 'recovery_codes_left': 8}
    assert all(c not in str(row['recovery_hashes']) for c in codes)  # only hashes are stored
    assert await user_mfa.check(row, code=None, recovery_code=codes[0].upper()) == 'recovery'
    with pytest.raises(HTTPException) as again:
        await user_mfa.check(await _user(mdb), code=None, recovery_code=codes[0])
    assert again.value.status_code == 401
    assert user_mfa.status(await _user(mdb))['recovery_codes_left'] == 7


async def test_a_code_works_once_and_wrong_codes_use_the_given_status(mdb):
    secret, _ = await _enable(mdb)
    # The code that confirmed setup is already used; the next step's code works once.
    later = time.time() + 30
    code = totp.code_at(secret, totp.step_for(later))
    user = await _user(mdb)
    user['mfa_last_step'] = totp.step_for(time.time()) - 5  # pretend an older code was the last one used
    await mdb.users.update_one({'id': 'u1'}, {'$set': {'mfa_last_step': user['mfa_last_step']}})
    assert await user_mfa.check(user, code=code, recovery_code=None) == 'code'
    with pytest.raises(HTTPException) as replay:
        await user_mfa.check(user, code=code, recovery_code=None)  # same stale copy of the user: the database refuses it
    assert replay.value.status_code == 401
    with pytest.raises(HTTPException) as inside_app:
        await user_mfa.check(await _user(mdb), code='123456', recovery_code=None, wrong=400)
    assert inside_app.value.status_code == 400


async def test_too_many_code_tries_are_rate_limited(mdb):
    await _enable(mdb)
    user = await _user(mdb)
    statuses = []
    for _ in range(21):
        try:
            await user_mfa.check(user, code='000000', recovery_code=None)
        except HTTPException as exc:
            statuses.append(exc.status_code)
    assert statuses.count(401) == 19 and statuses[-1] == 429  # setup used one try; then 19 wrong; the 21st is blocked


async def test_turn_off_and_new_recovery_codes(mdb):
    _, old = await _enable(mdb)
    fresh = await user_mfa.new_recovery_codes(await _user(mdb))
    assert set(fresh).isdisjoint(old)
    with pytest.raises(HTTPException):
        await user_mfa.check(await _user(mdb), code=None, recovery_code=old[1])
    await user_mfa.turn_off('u1')
    row = await _user(mdb)
    assert user_mfa.status(row) == {'enabled': False, 'enabled_at': None, 'recovery_codes_left': 0}
    assert row['mfa_secret'] is None and row['recovery_hashes'] == []
