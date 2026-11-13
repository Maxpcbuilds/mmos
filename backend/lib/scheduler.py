"""In-process scheduler: once a minute, run due automations, deliver queued email, reconcile online payments,
retry billing follow-ups (cancel replaced mandates, refunds) and check for subscription charges we haven't heard about.

Started from the FastAPI lifespan. Safe with several workers or restarts: runs are claimed per
(business, job, period) and each email row is claimed before sending (see lib.automations / lib.notify).
Set SCHEDULER_ENABLED=false to switch it off (for example on a read-only replica).
"""

import asyncio
import logging
import os
from datetime import datetime, timezone

from lib import automations, billing_flow, billing_tasks, notify, payments

logger = logging.getLogger(__name__)
TICK_SECONDS = 60


async def tick(now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    return {'runs': await automations.run_due(now), 'delivery': await notify.deliver_due(now), 'online': await payments.reconcile(now),
            'billing_tasks': await billing_tasks.run_due(now), 'subscriptions': await billing_flow.reconcile(now)}


async def _loop() -> None:
    await asyncio.sleep(5)  # let startup finish first
    while True:
        try:
            await tick()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - the loop must survive any single failure
            logger.exception('Scheduler tick failed')
        await asyncio.sleep(TICK_SECONDS)


def enabled() -> bool:
    return os.environ.get('SCHEDULER_ENABLED', 'true').strip().lower() not in ('0', 'false', 'off', 'no')


def start() -> asyncio.Task | None:
    if not enabled():
        logger.info('Scheduler disabled by SCHEDULER_ENABLED')
        return None
    return asyncio.create_task(_loop(), name='maximumos-scheduler')
