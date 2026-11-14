"""Encrypted daily database backups to S3-compatible storage (AWS S3, Cloudflare R2, Backblaze B2, ...).

What is saved: every collection except short-lived security rows (sessions, rate limits, login attempts,
pending admin and two-step sign-ins), as gzipped JSON lines in MongoDB Extended JSON so dates and ids come back
exactly. The archive is sealed with Fernet (AES-128-CBC + HMAC-SHA256) using a key derived from
BACKUP_KEY. Keep a copy of BACKUP_KEY offline: without it no backup can be restored.

When: once a day after 02:30 IST (the scheduler calls run_due every minute; each day is claimed once,
so several workers never back up twice). Failed runs are retried up to 3 times, an hour apart.
Every 7 days the latest backup is downloaded, decrypted and counted against its manifest (a restore
drill) so a broken backup is noticed long before it is needed.
Keeps: the last 14 daily backups plus the first backup of each month for 12 months.
Restore: ops/restore_backup.py (into an empty database; --verify-only repeats the drill by hand).

Configuration (server environment only):
  BACKUP_KEY                     long random string (at least 32 characters)
  BACKUP_S3_BUCKET               bucket name
  BACKUP_S3_ACCESS_KEY_ID / BACKUP_S3_SECRET_ACCESS_KEY
  BACKUP_S3_ENDPOINT             e.g. https://<account>.r2.cloudflarestorage.com (empty for AWS)
  BACKUP_S3_REGION               e.g. ap-south-1, or auto for R2
  BACKUP_S3_PREFIX               optional folder, default maximumos/
  BACKUP_DIR                     local folder instead of S3 — development and tests only
"""

import asyncio
import base64
import gzip
import io
import json
import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from bson import json_util
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from pymongo.errors import DuplicateKeyError

from lib.db import db

logger = logging.getLogger(__name__)
IST = ZoneInfo('Asia/Kolkata')
FORMAT = 1
DAILY_AT = (2, 30)  # IST
KEEP_DAILY = 14
KEEP_MONTHLY = 12
MAX_ATTEMPTS = 3
RETRY_AFTER = timedelta(hours=1)
STALE_RUN = timedelta(hours=1)
DRILL_EVERY = timedelta(days=7)
MIN_KEY_LENGTH = 32
# Short-lived security rows: restoring them would only revive old sign-ins and counters.
EXCLUDED = frozenset({'sessions', 'admin_sessions', 'admin_pending', 'mfa_pending', 'rate_limits', 'login_attempts'})
_JSON = json_util.JSONOptions(json_mode=json_util.JSONMode.CANONICAL, tz_aware=True, tzinfo=timezone.utc)
SUFFIX = '.jsonl.gz.enc'


class BackupError(Exception):
    pass


# ---------------------------------------------------------------- configuration and storage

def config_status(env=os.environ) -> dict:
    key = env.get('BACKUP_KEY') or ''
    bucket, folder = (env.get('BACKUP_S3_BUCKET') or '').strip(), (env.get('BACKUP_DIR') or '').strip()
    problems = []
    if not key:
        problems.append('BACKUP_KEY is not set')
    elif len(key) < MIN_KEY_LENGTH:
        problems.append(f'BACKUP_KEY is shorter than {MIN_KEY_LENGTH} characters')
    if bucket:
        missing = [name for name in ('BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY') if not (env.get(name) or '').strip()]
        problems += [f'{name} is not set' for name in missing]
        target = 's3'
    elif folder:
        target = 'dir'
    else:
        target = None
        problems.append('No backup storage: set BACKUP_S3_BUCKET (and its keys)')
    return {'configured': not problems, 'target': target, 'problems': problems,
            'where': f's3://{bucket}/{prefix(env)}' if target == 's3' else folder if target == 'dir' else None}


def prefix(env=os.environ) -> str:
    value = (env.get('BACKUP_S3_PREFIX') or 'maximumos/').strip().lstrip('/')
    return value if not value or value.endswith('/') else value + '/'


class DirStore:
    """Local folder — development and tests only (it is on the same machine as the database)."""

    def __init__(self, root: str):
        self.root = Path(root)

    def put(self, key: str, data: bytes) -> None:
        path = self.root / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def get(self, key: str) -> bytes:
        return (self.root / key).read_bytes()

    def keys(self) -> list[str]:
        return sorted(p.relative_to(self.root).as_posix() for p in self.root.rglob(f'*{SUFFIX}')) if self.root.exists() else []

    def delete(self, key: str) -> None:
        (self.root / key).unlink(missing_ok=True)


class S3Store:
    def __init__(self, env=os.environ):
        import boto3  # only needed when backups go to S3
        self.bucket, self.prefix = env['BACKUP_S3_BUCKET'].strip(), prefix(env)
        self.client = boto3.client(
            's3', endpoint_url=(env.get('BACKUP_S3_ENDPOINT') or '').strip() or None, region_name=(env.get('BACKUP_S3_REGION') or '').strip() or None,
            aws_access_key_id=env['BACKUP_S3_ACCESS_KEY_ID'].strip(), aws_secret_access_key=env['BACKUP_S3_SECRET_ACCESS_KEY'].strip(),
        )

    def put(self, key: str, data: bytes) -> None:
        self.client.put_object(Bucket=self.bucket, Key=self.prefix + key, Body=data, ContentType='application/octet-stream')

    def get(self, key: str) -> bytes:
        return self.client.get_object(Bucket=self.bucket, Key=self.prefix + key)['Body'].read()

    def keys(self) -> list[str]:
        out = []
        for page in self.client.get_paginator('list_objects_v2').paginate(Bucket=self.bucket, Prefix=self.prefix):
            out += [item['Key'][len(self.prefix):] for item in page.get('Contents', []) if item['Key'].endswith(SUFFIX)]
        return sorted(out)

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=self.prefix + key)


def store(env=os.environ):
    status = config_status(env)
    if not status['configured']:
        raise BackupError('; '.join(status['problems']))
    return S3Store(env) if status['target'] == 's3' else DirStore(env['BACKUP_DIR'])


def _fernet(env=os.environ) -> Fernet:
    material = (env.get('BACKUP_KEY') or '').encode()
    if len(material) < MIN_KEY_LENGTH:
        raise BackupError(f'BACKUP_KEY must be at least {MIN_KEY_LENGTH} characters')
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=b'maximumos', info=b'maximumos backups v1').derive(material)
    return Fernet(base64.urlsafe_b64encode(key))


# ---------------------------------------------------------------- archive format

def object_key(at: datetime) -> str:
    at = at.astimezone(timezone.utc)
    return f'{at:%Y/%m}/maximumos-{at:%Y%m%d-%H%M%S}Z{SUFFIX}'


def key_time(key: str) -> datetime | None:
    try:
        stamp = key.rsplit('/', 1)[-1].removeprefix('maximumos-').removesuffix('Z' + SUFFIX)
        return datetime.strptime(stamp, '%Y%m%d-%H%M%S').replace(tzinfo=timezone.utc)
    except ValueError:
        return None


async def export_archive(database=None, at: datetime | None = None) -> tuple[bytes, dict]:
    """Every collection (minus EXCLUDED) as gzipped JSON lines. Returns (bytes, manifest)."""
    database = database if database is not None else db
    at = at or datetime.now(timezone.utc)
    names = sorted(n for n in await database.list_collection_names() if n not in EXCLUDED and not n.startswith('system.'))
    counts: dict[str, int] = {}
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode='wb', mtime=0) as out:
        out.write((json.dumps({'maximumos_backup': FORMAT, 'created_at': at.isoformat()}) + '\n').encode())
        for name in names:
            counts[name] = 0
            async for doc in database[name].find({}):
                out.write((json_util.dumps({'c': name, 'd': doc}, json_options=_JSON) + '\n').encode())
                counts[name] += 1
        manifest = {'collections': counts, 'documents': sum(counts.values()), 'created_at': at.isoformat()}
        out.write((json.dumps({'manifest': manifest}) + '\n').encode())
    return buffer.getvalue(), manifest


def seal(archive: bytes, env=os.environ) -> bytes:
    return _fernet(env).encrypt(archive)


def open_archive(sealed: bytes, env=os.environ) -> bytes:
    try:
        return _fernet(env).decrypt(sealed)
    except InvalidToken as exc:
        raise BackupError('This backup could not be decrypted: wrong BACKUP_KEY or a damaged file') from exc


def read_archive(archive: bytes):
    """Yield (collection, document) pairs; checks the header and that the counts match the manifest."""
    with gzip.GzipFile(fileobj=io.BytesIO(archive)) as data:
        lines = iter(data)
        header = json.loads(next(lines))
        if header.get('maximumos_backup') != FORMAT:
            raise BackupError('Not a MAXIMUMOS backup (or an unknown format)')
        seen: dict[str, int] = {}
        manifest = None
        for raw in lines:
            row = json_util.loads(raw, json_options=_JSON)
            if 'manifest' in row:
                manifest = row['manifest']
                break
            seen[row['c']] = seen.get(row['c'], 0) + 1
            yield row['c'], row['d']
    if manifest is None:
        raise BackupError('The backup is incomplete (no manifest at the end)')
    expected = {k: v for k, v in manifest['collections'].items() if v}
    if seen != expected:
        raise BackupError('The backup does not match its manifest')


def verify(archive: bytes) -> dict:
    counts: dict[str, int] = {}
    for name, _doc in read_archive(archive):
        counts[name] = counts.get(name, 0) + 1
    return {'collections': counts, 'documents': sum(counts.values())}


def prune_plan(keys: list[str], now: datetime) -> list[str]:
    """Which backups to delete: keep the newest KEEP_DAILY, plus the first one of each of the last KEEP_MONTHLY months."""
    dated = sorted(((key_time(k), k) for k in keys if key_time(k)), reverse=True)
    keep = {k for _, k in dated[:KEEP_DAILY]}
    firsts: dict[str, tuple[datetime, str]] = {}
    for at, k in dated:
        month = f'{at:%Y-%m}'
        if month not in firsts or at < firsts[month][0]:
            firsts[month] = (at, k)
    cutoff = (now.astimezone(timezone.utc).replace(day=1) - timedelta(days=31 * (KEEP_MONTHLY - 1))).strftime('%Y-%m')
    keep |= {k for month, (_, k) in firsts.items() if month >= cutoff}
    return [k for _, k in dated if k not in keep]


# ---------------------------------------------------------------- runs

def _expires(now: datetime) -> datetime:
    return now + timedelta(days=400)


async def _record(run_id: str, update: dict) -> None:
    await db.backup_runs.update_one({'_id': run_id}, {'$set': update})


async def run_backup(now: datetime | None = None, *, run_id: str | None = None, by: str = 'scheduler', env=os.environ) -> dict:
    """Export, seal, upload, prune. Records the outcome in backup_runs; never raises for storage problems."""
    now = now or datetime.now(timezone.utc)
    run_id = run_id or f'manual:{uuid.uuid4().hex[:12]}'
    if run_id.startswith('manual:'):
        await db.backup_runs.insert_one({'_id': run_id, 'kind': 'backup', 'status': 'running', 'by': by, 'started_at': now.isoformat(), 'attempts': 1,
                                         'expires_at': _expires(now)})
    try:
        target = store(env)
        archive, manifest = await export_archive(at=now)
        sealed = seal(archive, env)
        key = object_key(now)
        await asyncio.to_thread(target.put, key, sealed)
        removed = prune_plan(await asyncio.to_thread(target.keys), now)
        for old in removed:
            await asyncio.to_thread(target.delete, old)
        done = datetime.now(timezone.utc)
        result = {'status': 'done', 'finished_at': done.isoformat(), 'key': key, 'size_bytes': len(sealed), 'documents': manifest['documents'],
                  'collections': len(manifest['collections']), 'pruned': len(removed), 'seconds': round((done - now).total_seconds(), 1), 'error': None}
    except Exception as exc:  # noqa: BLE001 - a failed backup is recorded and retried, never crashes the scheduler
        logger.exception('Backup failed')
        result = {'status': 'failed', 'finished_at': datetime.now(timezone.utc).isoformat(), 'error': _safe_error(exc),
                  'next_attempt_at': (now + RETRY_AFTER).isoformat()}
    await _record(run_id, result)
    return {'id': run_id, **result}


async def run_drill(now: datetime | None = None, *, by: str = 'scheduler', env=os.environ) -> dict:
    """Download the newest backup, decrypt it and check every document against its manifest."""
    now = now or datetime.now(timezone.utc)
    run_id = f'drill:{uuid.uuid4().hex[:12]}'
    await db.backup_runs.insert_one({'_id': run_id, 'kind': 'drill', 'status': 'running', 'by': by, 'started_at': now.isoformat(), 'expires_at': _expires(now)})
    try:
        target = store(env)
        keys = await asyncio.to_thread(target.keys)
        if not keys:
            raise BackupError('There is no backup to test yet')
        latest = max(keys, key=lambda k: key_time(k) or datetime.min.replace(tzinfo=timezone.utc))
        sealed = await asyncio.to_thread(target.get, latest)
        counted = await asyncio.to_thread(lambda: verify(open_archive(sealed, env)))
        result = {'status': 'done', 'finished_at': datetime.now(timezone.utc).isoformat(), 'key': latest, 'documents': counted['documents'],
                  'collections': len(counted['collections']), 'error': None}
    except Exception as exc:  # noqa: BLE001
        logger.exception('Restore drill failed')
        result = {'status': 'failed', 'finished_at': datetime.now(timezone.utc).isoformat(), 'error': _safe_error(exc)}
    await _record(run_id, result)
    return {'id': run_id, **result}


def _safe_error(exc: Exception) -> str:
    """Error text for the console: the type and message, never longer than 240 characters, never a secret."""
    text = f'{type(exc).__name__}: {exc}'
    for name in ('BACKUP_KEY', 'BACKUP_S3_SECRET_ACCESS_KEY', 'BACKUP_S3_ACCESS_KEY_ID'):
        value = os.environ.get(name)
        if value and len(value) >= 8:
            text = text.replace(value, '***')
    return text[:240]


def ist_day(now: datetime) -> str:
    return now.astimezone(IST).date().isoformat()


async def run_due(now: datetime | None = None, env=os.environ) -> str:
    """Called every scheduler tick. Returns what happened: off | waiting | busy | done | failed | drill."""
    now = now or datetime.now(timezone.utc)
    if not config_status(env)['configured']:
        return 'off'
    local = now.astimezone(IST)
    if (local.hour, local.minute) < DAILY_AT:
        return await _drill_due(now, env)
    run_id = f'daily:{ist_day(now)}'
    try:
        await db.backup_runs.insert_one({'_id': run_id, 'kind': 'backup', 'status': 'running', 'by': 'scheduler', 'started_at': now.isoformat(),
                                         'attempts': 1, 'expires_at': _expires(now)})
    except DuplicateKeyError:
        # Retry a failed day (up to MAX_ATTEMPTS, an hour apart) or take over a run that died mid-way.
        claimed = await db.backup_runs.find_one_and_update(
            {'_id': run_id, '$or': [
                {'status': 'failed', 'attempts': {'$lt': MAX_ATTEMPTS}, 'next_attempt_at': {'$lte': now.isoformat()}},
                {'status': 'running', 'started_at': {'$lte': (now - STALE_RUN).isoformat()}},
            ]},
            {'$set': {'status': 'running', 'started_at': now.isoformat()}, '$inc': {'attempts': 1}},
        )
        if not claimed:
            return await _drill_due(now, env)
    result = await run_backup(now, run_id=run_id, env=env)
    return result['status'] if result['status'] == 'failed' else 'done'


async def _drill_due(now: datetime, env) -> str:
    last = await db.backup_runs.find_one({'kind': 'drill'}, sort=[('started_at', -1)])
    if last and datetime.fromisoformat(last['started_at']) > now - DRILL_EVERY:
        return 'waiting'
    if not await db.backup_runs.find_one({'kind': 'backup', 'status': 'done'}):
        return 'waiting'
    # Claim the drill slot for this week so several workers don't all download the backup.
    slot = f'drillslot:{now.astimezone(IST):%G-W%V}'
    try:
        await db.backup_runs.insert_one({'_id': slot, 'kind': 'drill_slot', 'started_at': now.isoformat(), 'expires_at': now + timedelta(days=30)})
    except DuplicateKeyError:
        return 'waiting'
    result = await run_drill(now, env=env)
    return 'drill' if result['status'] == 'done' else 'failed'


async def overview(now: datetime | None = None, env=os.environ) -> dict:
    """For the admin console: configuration, last good backup, last failure, last drill, recent runs."""
    now = now or datetime.now(timezone.utc)
    runs = await db.backup_runs.find({'kind': {'$in': ['backup', 'drill']}}, {'expires_at': 0}).sort('started_at', -1).limit(30).to_list(30)
    for run in runs:
        run['id'] = run.pop('_id')
    last_ok = next((r for r in runs if r['kind'] == 'backup' and r['status'] == 'done'), None)
    last_backup = next((r for r in runs if r['kind'] == 'backup'), None)
    last_drill = next((r for r in runs if r['kind'] == 'drill' and r['status'] != 'running'), None)
    return {'config': config_status(env), 'last_success': last_ok, 'last_backup': last_backup, 'last_drill': last_drill, 'runs': runs,
            'as_of': now.isoformat()}
