"""Follow-up calls to Razorpay after a plan switch: cancel the replaced mandate and refund unused days.

Each task is a row in `billing_tasks` with a unique `dedupe_key`, tried right away and then retried by
the scheduler (1 min, 5 min, 30 min, 2 h, 6 h). Rows are claimed with a conditional update so two
workers never run the same task. A refund is checked against the payment's existing refunds before
retrying, so a crash between "Razorpay refunded" and "we saved it" can never refund twice.
"""

import logging
import uuid
from datetime import datetime, timedelta, timezone

from pymongo.errors import DuplicateKeyError

from lib import notify, platform_bills, razorpay
from lib.db import db
from lib.receivables import format_inr

logger = logging.getLogger(__name__)
RETRY_SECONDS = (60, 300, 1800, 7200, 21600)
MAX_ATTEMPTS = len(RETRY_SECONDS) + 1
CLAIM = timedelta(minutes=5)
BATCH = 20


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def queue(org_id: str, kind: str, params: dict, dedupe_key: str, *, now: datetime | None = None, run_now: bool = True) -> dict | None:
    now = now or utcnow()
    task = {'id': str(uuid.uuid4()), 'org_id': org_id, 'kind': kind, 'params': params, 'dedupe_key': dedupe_key, 'status': 'pending',
            'attempts': 0, 'next_attempt_at': now.isoformat(), 'claimed_until': None, 'last_error': None, 'result': None,
            'created_at': now.isoformat(), 'done_at': None}
    try:
        await db.billing_tasks.insert_one(dict(task))
    except DuplicateKeyError:
        return await db.billing_tasks.find_one({'dedupe_key': dedupe_key}, {'_id': 0})
    if run_now:
        await run_one(task['id'], now)
    return await db.billing_tasks.find_one({'id': task['id']}, {'_id': 0})


async def run_due(now: datetime | None = None) -> int:
    now = now or utcnow()
    stamp = now.isoformat()
    due = {'$or': [{'status': 'pending', 'next_attempt_at': {'$lte': stamp}}, {'status': 'running', 'claimed_until': {'$lt': stamp}}]}
    ids = [row['id'] for row in await db.billing_tasks.find(due, {'_id': 0, 'id': 1}).limit(BATCH).to_list(BATCH)]
    done = 0
    for task_id in ids:
        done += 1 if await run_one(task_id, now) == 'done' else 0
    return done


async def run_one(task_id: str, now: datetime) -> str:
    stamp = now.isoformat()
    claimed = await db.billing_tasks.update_one(
        {'id': task_id, '$or': [{'status': 'pending', 'next_attempt_at': {'$lte': stamp}}, {'status': 'running', 'claimed_until': {'$lt': stamp}}]},
        {'$set': {'status': 'running', 'claimed_until': (now + CLAIM).isoformat()}, '$inc': {'attempts': 1}})
    if not claimed.modified_count:
        return 'skipped'
    task = await db.billing_tasks.find_one({'id': task_id}, {'_id': 0})
    try:
        result = await _execute(task, now)
    except Exception as exc:  # noqa: BLE001 - every failure is recorded and retried
        attempts = task['attempts']
        final = attempts >= MAX_ATTEMPTS
        logger.warning('Billing task %s (%s) failed: %s', task['kind'], task_id, type(exc).__name__)
        await db.billing_tasks.update_one({'id': task_id}, {'$set': {
            'status': 'failed' if final else 'pending', 'claimed_until': None, 'last_error': str(exc)[:300],
            'next_attempt_at': None if final else (now + timedelta(seconds=RETRY_SECONDS[min(attempts - 1, len(RETRY_SECONDS) - 1)])).isoformat()}})
        if final:
            await notify.safe_notify_members(task['org_id'], 'system', 'Billing follow-up needs attention',
                                             'We could not finish a plan-change step with the payment provider. Our team has been alerted.', '/app/settings?tab=billing',
                                             dedupe=f'billing_task_failed:{task_id}')
        return 'failed'
    await db.billing_tasks.update_one({'id': task_id}, {'$set': {'status': 'done', 'claimed_until': None, 'result': result, 'done_at': utcnow().isoformat(), 'last_error': None}})
    return 'done'


def _already_finished(exc: razorpay.GatewayError) -> bool:
    text = str(exc).lower()
    return 'cancel' in text and ('status' in text or 'already' in text)


async def _execute(task: dict, now: datetime) -> dict:
    gw = razorpay.gateway()
    params = task['params']
    if task['kind'] == 'cancel_subscription':
        try:
            entity = await gw.cancel_subscription(params['subscription_id'], at_cycle_end=bool(params.get('at_cycle_end')))
            return {'status': entity.get('status')}
        except razorpay.GatewayError as exc:
            if _already_finished(exc):
                return {'status': 'already_cancelled'}
            raise
    if task['kind'] == 'refund':
        return await _refund(gw, task, now)
    raise ValueError(f'Unknown billing task {task["kind"]}')


async def _latest_paid_payment(gw, subscription_id: str) -> tuple[str | None, int]:
    paid = [row for row in await gw.subscription_invoices(subscription_id) if row.get('status') == 'paid' and row.get('payment_id')]
    paid.sort(key=lambda row: row.get('paid_at') or row.get('billing_start') or 0)
    return (paid[-1]['payment_id'], int(paid[-1].get('amount_paid') or paid[-1].get('amount') or 0)) if paid else (None, 0)


async def _refund(gw, task: dict, now: datetime) -> dict:
    params = task['params']
    payment_id, paid = params.get('payment_id'), int(params.get('paid_paise') or 0)
    if not payment_id:
        payment_id, paid = await _latest_paid_payment(gw, params['subscription_id'])
        if not payment_id:
            return {'status': 'nothing_to_refund'}
    amount = min(int(params['amount_paise']), paid) if paid else int(params['amount_paise'])
    if amount <= 0:
        return {'status': 'nothing_to_refund'}
    refund = None
    if task['attempts'] > 1:  # a previous attempt may have reached Razorpay before failing here
        refund = next((r for r in await gw.payment_refunds(payment_id) if (r.get('notes') or {}).get('task_id') == task['id']), None)
    if refund is None:
        refund = await gw.refund_payment(payment_id, amount, {'task_id': task['id'], 'org_id': task['org_id'], 'reason': 'plan_upgrade'})
    original = await db.platform_bills.find_one({'source_key': f'charge:{payment_id}'}, {'_id': 0})
    reason = params.get('reason') or 'Refund for unused days of your previous plan.'
    note = await platform_bills.issue_refund_note(task['org_id'], refund_id=refund['id'], amount_paise=int(refund.get('amount') or amount),
                                                  original=original, reason=reason, at=now)
    return {'status': 'refunded', 'refund_id': refund['id'], 'amount_paise': int(refund.get('amount') or amount), 'note': note['number'],
            'amount_text': format_inr(int(refund.get('amount') or amount))}
