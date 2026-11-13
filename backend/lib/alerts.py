"""Operations alerts: email MAXIMUMOS staff when a System health check turns critical.

Every 5 minutes (from the scheduler) the same checks as Admin → System health are evaluated. A check
that becomes critical sends one email; while it stays critical a reminder goes out every 6 hours; when it
recovers, one "back to normal" email. Recipients: ALERT_EMAILS (comma-separated) or, when unset, every
active super admin. Alerts are sent directly (not through the email queue), because a stuck queue is
one of the things being watched. If this process is down nothing can send alerts, so also point an
external uptime monitor at /api/health/ready (see ops/RUNBOOK.md).
"""

import logging
import os
from datetime import datetime, timedelta, timezone

from pymongo.errors import DuplicateKeyError

from lib import admin_health, email_templates
from lib.db import db
from lib.email import EMAIL_FROM_NAME, send_email
from lib.http_security import public_origin

logger = logging.getLogger(__name__)
EVERY = timedelta(minutes=5)
REPEAT_AFTER = timedelta(hours=6)
STATE_ID = 'alerts'


async def recipients(env=os.environ) -> list[str]:
    configured = [e.strip().lower() for e in (env.get('ALERT_EMAILS') or '').split(',') if '@' in e]
    if configured:
        return sorted(set(configured))
    admins = await db.platform_admins.find({'role': 'super_admin', 'active': True}, {'_id': 0, 'user_id': 1}).to_list(20)
    users = await db.users.find({'id': {'$in': [a['user_id'] for a in admins]}}, {'_id': 0, 'email': 1}).to_list(20)
    return sorted({u['email'].lower() for u in users if u.get('email')})


def plan(checks: list[dict], previous: dict, now: datetime) -> tuple[list[dict], list[str], dict]:
    """Which critical checks to email about, which recovered, and the new state. Pure: easy to test."""
    state, problems, resolved = {}, [], []
    for check in checks:
        if check['status'] != 'critical':
            continue
        before = previous.get(check['key'])
        last = datetime.fromisoformat(before['alerted_at']) if before and before.get('alerted_at') else None
        due = last is None or now - last >= REPEAT_AFTER
        if due:
            problems.append(check)
        state[check['key']] = {'label': check['label'], 'since': (before or {}).get('since', now.isoformat()),
                               'alerted_at': now.isoformat() if due else before['alerted_at']}
    resolved = [info['label'] for key, info in previous.items() if key not in state]
    return problems, resolved, state


async def run_due(now: datetime | None = None, env=os.environ) -> str:
    now = now or datetime.now(timezone.utc)
    try:
        row = await db.system_status.find_one_and_update(
            {'_id': STATE_ID, '$or': [{'checked_at': {'$lte': (now - EVERY).isoformat()}}, {'checked_at': {'$exists': False}}]},
            {'$set': {'checked_at': now.isoformat()}}, upsert=True,
        )
    except DuplicateKeyError:
        return 'waiting'  # another worker (or this one) checked less than 5 minutes ago
    previous = (row or {}).get('open') or {}
    report = await admin_health.checks(now)
    problems, resolved, state = plan(report['checks'], previous, now)
    outcome = 'quiet'
    if problems or resolved:
        to = await recipients(env)
        subject, html = email_templates.ops_alert(problems=[(c['label'], c['detail']) for c in problems], resolved=resolved,
                                                  url=f'{public_origin()}/admin/health', platform=EMAIL_FROM_NAME)
        sent = 0
        for address in to:
            try:
                await send_email(to=address, subject=subject, html=html)
                sent += 1
            except Exception:  # noqa: BLE001 - one bad address or a mail outage must not stop the checks
                logger.warning('Operations alert email failed')
        outcome = 'sent' if sent else 'no_recipient' if not to else 'send_failed'
        if not sent:
            state = previous  # nobody was told: the same problems and recoveries are retried on the next check
    await db.system_status.update_one({'_id': STATE_ID}, {'$set': {'open': state, 'last_outcome': outcome, 'last_alert_at': now.isoformat() if outcome == 'sent' else (row or {}).get('last_alert_at')}})
    return outcome
