"""System health for the admin console: is everything that runs in the background actually running?

Each check returns ok / warning / critical with a plain-language detail. Nothing here changes data.
"""

from datetime import datetime, timedelta, timezone

from lib import backups, metrics, razorpay
from lib.payments import MAX_TRANSFER_ATTEMPTS
from lib.db import db

SCHEDULER_LATE = timedelta(minutes=3)
SCHEDULER_DOWN = timedelta(minutes=15)
BACKUP_STALE = timedelta(hours=30)
DRILL_STALE = timedelta(days=8)
RANK = {'ok': 0, 'warning': 1, 'critical': 2}


def _dt(value):
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    parsed = datetime.fromisoformat(value)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _check(key: str, label: str, status: str, detail: str, value=None) -> dict:
    return {'key': key, 'label': label, 'status': status, 'detail': detail, 'value': value}


def _ago(delta: timedelta) -> str:
    seconds = int(delta.total_seconds())
    if seconds < 90:
        return f'{seconds} s ago'
    if seconds < 5400:
        return f'{seconds // 60} min ago'
    return f'{seconds // 3600} h ago'


async def traffic(now: datetime, hours: int = 24) -> dict:
    keys = [metrics.hour_key(now - timedelta(hours=n)) for n in range(hours)]
    totals = {'requests': 0, 'errors_5xx': 0, 'errors_4xx': 0, 'slow': 0}
    for row in await db.system_metrics.find({'_id': {'$in': keys}}).to_list(hours):
        for name in totals:
            totals[name] += int(row.get(name, 0))
    totals['error_rate_pct'] = round(totals['errors_5xx'] * 100 / totals['requests'], 2) if totals['requests'] else 0.0
    return totals


async def checks(now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    day_ago = (now - timedelta(days=1)).isoformat()
    out = []

    beat = await db.system_status.find_one({'_id': 'scheduler'}) or {}
    last = _dt(beat.get('last_run_at'))
    if not last:
        out.append(_check('scheduler', 'Background jobs', 'critical', 'The scheduler has not reported yet. Reminders, emails and billing follow-ups are not running.'))
    else:
        late = now - last
        status = 'ok' if late < SCHEDULER_LATE else 'warning' if late < SCHEDULER_DOWN else 'critical'
        error = f' Last error: {beat["last_error"]}.' if beat.get('last_error') and _dt(beat.get('last_error_at')) and now - _dt(beat['last_error_at']) < timedelta(hours=1) else ''
        out.append(_check('scheduler', 'Background jobs', 'warning' if error and status == 'ok' else status, f'Last ran {_ago(late)}.{error}', last.isoformat()))

    queued = await db.notifications.count_documents({'channel': 'email', 'status': {'$in': ['queued', 'sending']}})
    oldest = await db.notifications.find_one({'channel': 'email', 'status': 'queued'}, {'_id': 0, 'created_at': 1}, sort=[('created_at', 1)])
    failed = await db.notifications.count_documents({'channel': 'email', 'status': 'failed', 'created_at': {'$gte': day_ago}})
    sent = await db.notifications.count_documents({'channel': 'email', 'status': 'sent', 'created_at': {'$gte': day_ago}})
    waiting = now - _dt(oldest['created_at']) if oldest else timedelta(0)
    status = 'critical' if waiting > timedelta(hours=3) else 'warning' if failed or waiting > timedelta(minutes=30) else 'ok'
    out.append(_check('email', 'Email delivery', status, f'{sent} sent and {failed} failed in 24 h · {queued} waiting' + (f' (oldest {_ago(waiting)})' if oldest else ''), queued))

    pending = await db.billing_tasks.count_documents({'status': {'$in': ['pending', 'running']}})
    stuck = await db.billing_tasks.count_documents({'status': 'failed'})
    out.append(_check('billing_tasks', 'Billing follow-ups (cancellations, refunds)', 'critical' if stuck else 'warning' if pending > 5 else 'ok',
                      f'{stuck} gave up and need a person · {pending} waiting to retry', stuck))

    gw = razorpay.gateway()
    last_event = await db.billing_events.find_one({}, {'_id': 0, 'received_at': 1}, sort=[('received_at', -1)])
    events = await db.billing_events.count_documents({'received_at': {'$gte': now - timedelta(days=1)}})
    waiting_subs = await db.subscriptions.count_documents({'$or': [{'switch.status': 'authorized'}, {'autopay.status': 'authorized', 'status': {'$ne': 'active'}}]})
    if not gw.configured:
        out.append(_check('payments', 'Razorpay', 'warning', 'Razorpay keys are not set on this server, so paid plans cannot be bought.'))
    else:
        seen = f'last webhook {_ago(now - _dt(last_event["received_at"]))}' if last_event else 'no webhook received yet'
        out.append(_check('payments', 'Razorpay', 'ok', f'{"Test" if gw.key_id.startswith("rzp_test_") else "Live"} keys · {events} webhooks in 24 h · {seen} · '
                          f'{waiting_subs} subscription(s) waiting for a first charge', events))

    failed_runs = await db.automation_runs.count_documents({'status': 'failed', 'started_at': {'$gte': now - timedelta(days=7)}})
    out.append(_check('automations', 'Daily & weekly automations', 'warning' if failed_runs else 'ok', f'{failed_runs} failed run(s) in the last 7 days', failed_runs))

    gave_up = await db.online_payments.count_documents({'transfer_status': 'failed', 'transfer_attempts': {'$gte': MAX_TRANSFER_ATTEMPTS}})
    retrying = await db.online_payments.count_documents({'transfer_status': 'failed', 'transfer_attempts': {'$lt': MAX_TRANSFER_ATTEMPTS}})
    out.append(_check('transfers', 'Online payment transfers to businesses', 'critical' if gave_up else 'warning' if retrying else 'ok',
                      f'{gave_up} gave up after retries · {retrying} retrying' if gave_up or retrying else 'All transfers settled', gave_up))

    t = await traffic(now)
    status = 'critical' if t['error_rate_pct'] >= 5 else 'warning' if t['error_rate_pct'] >= 1 or t['slow'] > 50 else 'ok'
    out.append(_check('errors', 'API errors', status, f'{t["errors_5xx"]} server errors in {t["requests"]} requests (24 h) · {t["slow"]} slower than 2 s', t['error_rate_pct']))

    out.append(await backup_check(now))
    recent = await db.error_log.find({}, {'_id': 0, 'expires_at': 0}).sort('at', -1).limit(20).to_list(20)

    overall = max((c['status'] for c in out), key=RANK.get)
    return {'as_of': now.isoformat(), 'status': overall, 'checks': out, 'traffic_24h': t, 'recent_errors': recent}


async def backup_check(now: datetime) -> dict:
    config = backups.config_status()
    if not config['configured']:
        return _check('backups', 'Database backups', 'warning', 'Backups are not set up: ' + '; '.join(config['problems']) + '. See Launch checklist.')
    last_ok = await db.backup_runs.find_one({'kind': 'backup', 'status': 'done'}, sort=[('started_at', -1)])
    last = await db.backup_runs.find_one({'kind': 'backup', 'status': {'$ne': 'running'}}, sort=[('started_at', -1)])
    drill = await db.backup_runs.find_one({'kind': 'drill', 'status': {'$ne': 'running'}}, sort=[('started_at', -1)])
    if not last_ok:
        failed = f' The last attempt failed: {last["error"]}' if last and last.get('status') == 'failed' else ''
        return _check('backups', 'Database backups', 'critical' if failed else 'warning',
                      'No backup has finished yet. The first one runs after 02:30 IST, or use “Back up now”.' + failed)
    age = now - _dt(last_ok['finished_at'])
    if age > BACKUP_STALE:
        return _check('backups', 'Database backups', 'critical', f'The last good backup is {_ago(age)} old.', last_ok['finished_at'])
    if drill and drill.get('status') == 'failed':
        return _check('backups', 'Database backups', 'critical', f'The latest restore test failed: {drill.get("error")}', last_ok['finished_at'])
    detail = f'Last backup {_ago(age)} ({last_ok.get("documents", 0)} records, {round(last_ok.get("size_bytes", 0) / 1_048_576, 2)} MB).'
    if last and last.get('status') == 'failed':
        return _check('backups', 'Database backups', 'warning', detail + f' The latest attempt failed and will be retried: {last.get("error")}', last_ok['finished_at'])
    if not drill or now - _dt(drill['finished_at']) > DRILL_STALE:
        return _check('backups', 'Database backups', 'warning', detail + ' No restore test in the last 8 days.', last_ok['finished_at'])
    return _check('backups', 'Database backups', 'ok', detail + f' Restore test passed {_ago(now - _dt(drill["finished_at"]))}.', last_ok['finished_at'])
