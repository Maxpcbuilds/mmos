"""Criterion (Phase 9): a separate admin console with platform roles, mandatory authenticator codes and
audited, reason-logged support access. Runs against the deployed preview; the test admin row it creates
is removed at the end.
"""

import time
import uuid

import httpx

from lib import totp
from .helpers import HTTPS_API_URL, get_mongo_db_sync, https_client, register_account

ADMIN = HTTPS_API_URL.rstrip('/').removesuffix('/v1') + '/admin'  # .../api → .../api/admin


def _admin_client() -> httpx.Client:
    client = httpx.Client(base_url=ADMIN, timeout=30)
    token = client.get('/auth/csrf').json()['token']
    client.headers['X-CSRF-Token'] = token
    return client


def test_admin_sign_in_roles_and_reasoned_access():
    db = get_mongo_db_sync()
    with https_client() as owner, https_client() as staffer:
        email, password, resp = register_account(owner, 'tscheck-admin')
        org_id = resp.json()['organization']['id']
        register_account(staffer, 'tscheck-biz')
        user = db.users.find_one({'email': email})
        db.users.update_one({'id': user['id']}, {'$set': {'email_verified': True}})
        db.platform_admins.insert_one({'user_id': user['id'], 'role': 'support', 'active': True, 'version': 0, 'mfa_enabled': False,
                                       'created_at': 'tscheck', 'created_by': 'tscheck'})
        try:
            assert owner.get(ADMIN + '/overview').status_code == 401  # a business session never opens the console
            with _admin_client() as admin:
                assert admin.post('/auth/login', json={'email': email, 'password': 'wrong-password-1'}).status_code == 401
                start = admin.post('/auth/login', json={'email': email, 'password': password}).json()
                assert start['step'] == 'enroll' and start['secret']
                assert admin.post('/auth/mfa', json={'code': '000000'}).status_code == 401
                done = admin.post('/auth/mfa', json={'code': totp.code_at(start['secret'], totp.step_for(time.time()))})
                assert done.status_code == 200 and len(done.json()['recovery_codes']) == 8
                assert admin.get('/auth/session').json()['admin']['role'] == 'support'

                assert admin.get('/overview').status_code == 200
                assert admin.get('/revenue').status_code == 403 and admin.get('/config').status_code == 403  # support role
                assert admin.get(f'/organizations/{org_id}').status_code == 403  # needs a reason first
                assert admin.post(f'/organizations/{org_id}/access', json={'reason': 'short'}).status_code == 422
                assert admin.post(f'/organizations/{org_id}/access', json={'reason': f'tscheck {uuid.uuid4().hex[:6]} support access'}).status_code == 200
                assert admin.get(f'/organizations/{org_id}').json()['id'] == org_id
                assert any(a['action'] == 'support.access' for a in owner.get('/auth/activity').json())

                assert admin.post(f'/organizations/{org_id}/suspend', json={'reason': 'tscheck suspension check'}).status_code == 200
                assert owner.get('/customers').status_code == 423
                assert owner.get('/auth/me').json()['organization']['suspended'] is True
                assert owner.post('/support/tickets', json={'subject': 'tscheck question', 'category': 'account', 'message': 'Checking support while suspended.'}).status_code == 201
                assert admin.post(f'/organizations/{org_id}/restore', json={'reason': 'tscheck restore check'}).status_code == 200
                assert owner.get('/customers').status_code == 200
                assert admin.post('/auth/logout').status_code == 200
                assert admin.get('/auth/session').json()['admin'] is None
        finally:
            db.platform_admins.delete_one({'user_id': user['id']})
            db.admin_sessions.delete_many({'user_id': user['id']})
