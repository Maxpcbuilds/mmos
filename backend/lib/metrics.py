"""Lightweight operational metrics for the admin console's System health page.

Every API response is counted in memory (requests, 4xx, 5xx, slow > 2 s) per UTC hour and flushed to
`system_metrics` once a minute by the scheduler ($inc, so several workers add up correctly). The
scheduler also writes a heartbeat to `system_status` so a stopped scheduler is visible. No request
contents, paths with ids, or personal data are stored — only counts.
"""

import logging
from collections import defaultdict
from datetime import datetime, timezone

from lib.db import db

logger = logging.getLogger(__name__)
SLOW_SECONDS = 2.0
_pending: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))


def hour_key(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).strftime('%Y-%m-%dT%H')


def record(status: int, seconds: float, at: datetime | None = None) -> None:
    bucket = _pending[hour_key(at or datetime.now(timezone.utc))]
    bucket['requests'] += 1
    if status >= 500:
        bucket['errors_5xx'] += 1
    elif status >= 400:
        bucket['errors_4xx'] += 1
    if seconds >= SLOW_SECONDS:
        bucket['slow'] += 1


async def flush() -> int:
    """Move the in-memory counts into the database; returns how many hour buckets were written."""
    items = list(_pending.items())
    _pending.clear()
    for key, counts in items:
        try:
            await db.system_metrics.update_one({'_id': key}, {'$inc': dict(counts)}, upsert=True)
        except Exception:  # noqa: BLE001 - metrics must never break the app; put them back for the next flush
            for name, value in counts.items():
                _pending[key][name] += value
            logger.warning('Metrics flush failed')
            return 0
    return len(items)


async def heartbeat(component: str, now: datetime, summary: dict | None = None, error: str | None = None) -> None:
    update = {'last_run_at': now.isoformat()}
    if error:
        update.update(last_error=error[:300], last_error_at=now.isoformat())
    else:
        update['last_summary'] = {k: v for k, v in (summary or {}).items() if isinstance(v, (int, float, str, bool))}
    await db.system_status.update_one({'_id': component}, {'$set': update}, upsert=True)
