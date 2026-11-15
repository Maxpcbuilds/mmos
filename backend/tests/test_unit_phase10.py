"""Unit tests for Phase 10 logic that needs no server or database: backup archives (round trip, wrong key,
tampering, retention), alert planning, error-log path masking, legal details, launch helpers and the
sign-up consent rule."""

import asyncio
import os
from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId
from mongomock_motor import AsyncMongoMockClient
from pydantic import ValidationError

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:1')
os.environ.setdefault('DB_NAME', 'unit')
os.environ.setdefault('JWT_SECRET', 'unit-test-secret-value')
os.environ.setdefault('EMERGENT_EMAIL_KEY', 'unit')
os.environ.setdefault('EMAIL_FROM_NAME', 'MAXIMUMOS')
os.environ.setdefault('PUBLIC_APP_URL', 'https://localhost')

from lib import alerts, backups, launch, legal  # noqa: E402
from lib.http_security import safe_path  # noqa: E402
from models.auth import RegisterIn  # noqa: E402

KEY = {'BACKUP_KEY': 'k' * 40, 'BACKUP_DIR': 'unused'}
NOW = datetime(2026, 11, 14, 21, 30, tzinfo=timezone.utc)


def _archive():
    db = AsyncMongoMockClient(tz_aware=True)['unit_backup']

    async def fill():
        await db.invoices.insert_many([{'_id': ObjectId(), 'id': f'inv{i}', 'total_paise': 1000 * i, 'issued_at': NOW} for i in range(3)])
        await db.customers.insert_one({'id': 'c1', 'name': 'Asha', 'notes': [{'note': 'x', 'at': NOW}]})
        await db.sessions.insert_one({'token_hash': 'secret-session'})  # never backed up
        return await backups.export_archive(db, NOW)
    return asyncio.run(fill())


# ---------- backups ----------

def test_backup_round_trip_keeps_types_and_skips_sessions():
    archive, manifest = _archive()
    assert manifest['collections'] == {'customers': 1, 'invoices': 3} and manifest['documents'] == 4
    sealed = backups.seal(archive, KEY)
    assert b'Asha' not in sealed and b'inv1' not in sealed  # encrypted, not just compressed
    rows = list(backups.read_archive(backups.open_archive(sealed, KEY)))
    invoice = next(d for c, d in rows if c == 'invoices')
    assert isinstance(invoice['_id'], ObjectId) and invoice['issued_at'] == NOW  # ids and dates come back exactly
    assert not any(c == 'sessions' for c, _ in rows)


def test_backup_needs_the_right_key():
    archive, _ = _archive()
    sealed = backups.seal(archive, KEY)
    with pytest.raises(backups.BackupError, match='decrypted'):
        backups.open_archive(sealed, {'BACKUP_KEY': 'z' * 40})
    with pytest.raises(backups.BackupError):
        backups.seal(archive, {'BACKUP_KEY': 'too-short'})


def test_a_truncated_backup_is_detected():
    import gzip
    archive, _ = _archive()
    lines = gzip.decompress(archive).splitlines(keepends=True)
    damaged = gzip.compress(b''.join(lines[:-2]))  # lost the last document and the manifest
    with pytest.raises(backups.BackupError):
        backups.verify(damaged)


def test_backup_config_reports_what_is_missing():
    assert backups.config_status({})['problems'] == ['BACKUP_KEY is not set', 'No backup storage: set BACKUP_S3_BUCKET (and its keys)']
    s3 = backups.config_status({'BACKUP_KEY': 'k' * 40, 'BACKUP_S3_BUCKET': 'b', 'BACKUP_S3_ACCESS_KEY_ID': 'a'})
    assert not s3['configured'] and s3['problems'] == ['BACKUP_S3_SECRET_ACCESS_KEY is not set']
    ok = backups.config_status({'BACKUP_KEY': 'k' * 40, 'BACKUP_S3_BUCKET': 'b', 'BACKUP_S3_ACCESS_KEY_ID': 'a', 'BACKUP_S3_SECRET_ACCESS_KEY': 's'})
    assert ok['configured'] and ok['where'] == 's3://b/maximumos/'


def test_retention_keeps_14_days_and_one_per_month_for_a_year():
    keys = [backups.object_key(NOW - timedelta(days=d)) for d in range(400)]
    deleted = set(backups.prune_plan(keys, NOW))
    kept = [k for k in keys if k not in deleted]
    assert all(k in kept for k in keys[:14])  # the newest 14
    months = {backups.key_time(k).strftime('%Y-%m') for k in kept[14:]}
    assert len(months) == len(kept[14:]) and 11 <= len(months) <= 12  # one per earlier month
    assert backups.key_time(keys[-1]) and keys[-1] in deleted  # older than a year goes


def test_object_keys_parse_back():
    key = backups.object_key(NOW)
    assert key == '2026/11/maximumos-20261114-213000Z.jsonl.gz.enc' and backups.key_time(key) == NOW


# ---------- alerts ----------

def _check(key, status):
    return {'key': key, 'label': key.title(), 'status': status, 'detail': 'd'}


def test_alert_once_then_every_six_hours_then_recovered():
    problems, resolved, state = alerts.plan([_check('email', 'critical'), _check('backups', 'warning')], {}, NOW)
    assert [p['key'] for p in problems] == ['email'] and resolved == [] and list(state) == ['email']
    problems, _, state2 = alerts.plan([_check('email', 'critical')], state, NOW + timedelta(hours=1))
    assert problems == [] and state2['email']['alerted_at'] == NOW.isoformat()  # no repeat within 6 h
    problems, _, state3 = alerts.plan([_check('email', 'critical')], state2, NOW + timedelta(hours=6))
    assert [p['key'] for p in problems] == ['email'] and state3['email']['since'] == NOW.isoformat()
    problems, resolved, state4 = alerts.plan([_check('email', 'ok')], state3, NOW + timedelta(hours=7))
    assert problems == [] and resolved == ['Email'] and state4 == {}


# ---------- error log, legal, launch, consent ----------

def test_error_log_paths_never_keep_tokens_or_ids():
    assert safe_path('/api/v1/pay/uM-DCPZmp2q5CrJnZzCZx9Sg/claim') == '/api/v1/pay/:id/claim'
    assert safe_path('/api/v1/customers/5aab0a7a-6af8-481e-b2ee-b77e3f91a337') == '/api/v1/customers/:id'
    assert safe_path('/api/v1/finance/summary') == '/api/v1/finance/summary'


def test_legal_details_default_to_maximumlabs_and_need_no_street_address():
    bare = legal.details({'SUPPORT_INBOX_EMAIL': 'inbox@internal.test'})
    assert bare['legal_name'] == 'MAXIMUMLABS' and bare['contact_email'] == 'maximumlabs.in@gmail.com'
    assert bare['grievance_email'] == 'maximumlabs.support@gmail.com'  # privacy requests have their own inbox
    assert bare['grievance_officer'] == 'Sarish Kumar'
    assert bare['support_hours'] == legal.DEFAULT_SUPPORT_HOURS and bare['address'] == '' and bare['ai_billing'] == 'free'
    assert bare['city'] == 'Chennai, Tamil Nadu'
    assert bare['complete'] and bare['missing'] == [] and bare['version'] == legal.LEGAL_VERSION  # nothing left to fill in
    other = legal.details({'GRIEVANCE_OFFICER_NAME': 'S. Officer', 'GEMINI_BILLING': 'paid'})
    assert other['grievance_officer'] == 'S. Officer' and other['complete'] and other['ai_billing'] == 'paid'
    company = legal.details({'PLATFORM_LEGAL_NAME': 'Maxlabs Pvt Ltd', 'PLATFORM_CONTACT_EMAIL': 'hi@x.in', 'GRIEVANCE_OFFICER_EMAIL': 'dpo@x.in',
                             'PLATFORM_SUPPORT_HOURS': 'weekdays from 10 am to 6 pm IST', 'PLATFORM_CITY': 'Bengaluru, Karnataka'})
    assert (company['legal_name'], company['contact_email'], company['grievance_email']) == ('Maxlabs Pvt Ltd', 'hi@x.in', 'dpo@x.in')
    assert company['support_hours'] == 'weekdays from 10 am to 6 pm IST' and company['city'] == 'Bengaluru, Karnataka'


def test_own_domain_for_dns_checks():
    assert launch.own_domain({'PUBLIC_APP_URL': 'https://app.maximumos.in'}) == 'maximumos.in'
    assert launch.own_domain({'PUBLIC_APP_URL': 'https://maximumos--8sj7dcyq.preview.emergentagent.com'}) is None
    assert launch.own_domain({'PUBLIC_APP_URL': 'https://x.emergentagent.com', 'PLATFORM_DOMAIN': 'maximumos.in'}) == 'maximumos.in'


def test_sign_up_requires_accepting_terms():
    body = {'business_name': 'Nimbus', 'owner_name': 'Ananya', 'email': 'a@nimbus.in', 'business_type': 'services', 'password': 'Strong9Pass'}
    with pytest.raises(ValidationError, match='Terms of Service'):
        RegisterIn(**body)
    with pytest.raises(ValidationError):
        RegisterIn(**body, accept_terms=False)
    assert RegisterIn(**body, accept_terms=True).accept_terms is True
    record = legal.consent_record('203.0.113.9', NOW.isoformat())
    assert record == {'kind': 'terms_privacy', 'version': legal.LEGAL_VERSION, 'at': NOW.isoformat(), 'ip': '203.0.113.9'}


def test_every_id_endpoint_is_in_the_cross_business_test():
    """A new endpoint that takes a record id must be added to tests/isolation_routes.py (and so to the isolation test)."""
    import re
    from fastapi.routing import APIRoute

    import server
    from tests.isolation_routes import ID_ROUTES, NOT_RECORD_IDS

    def walk(routes):
        for r in routes:
            if hasattr(r, 'effective_route_contexts'):
                yield from r.effective_route_contexts()
            elif isinstance(r, APIRoute):
                yield r

    found = set()
    for route in walk(server.app.routes):
        params = set(re.findall(r'{(\w+)}', route.path))
        if route.path.startswith('/api/v1/') and params and not params <= NOT_RECORD_IDS:
            found |= {(m, route.path.removeprefix('/api/v1')) for m in route.methods}
    assert found == ID_ROUTES, {'missing from the test': sorted(found - ID_ROUTES), 'no longer in the app': sorted(ID_ROUTES - found)}
