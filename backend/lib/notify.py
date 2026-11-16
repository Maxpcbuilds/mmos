"""Notifications: one `notifications` collection is the email and WhatsApp outbox, the delivery log and the in-app inbox.

Email and WhatsApp: enqueue_email() / enqueue_whatsapp() store the rendered message under a unique dedupe key, so the same reminder can
never be queued twice. deliver_due() sends queued mail with retries (after 5 min, 30 min, 2 h; 4 attempts)
and re-checks, right before sending, that the message is still wanted (invoice unpaid, recipient still
subscribed or still agreeing to WhatsApp, automation still on). Every outcome is recorded on the row. WhatsApp
delivery receipts (delivered, read, failed) arrive later by webhook (lib/whatsapp.handle_webhook).

In-app: notify_members() writes one row per member, honouring their role and preferences. Notification
failures never break the request that triggered them.
"""

import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from lib import whatsapp
from lib.db import db
from lib.email import send_email
from lib.automation_rules import CUSTOMER_CATEGORIES, ESSENTIAL, PREFERENCES, allowed_preferences
from lib.receivables import resolved_status, today_ist

logger = logging.getLogger(__name__)

RETRY_AFTER = (timedelta(minutes=5), timedelta(minutes=30), timedelta(hours=2))
MAX_ATTEMPTS = len(RETRY_AFTER) + 1
CLAIM_LEASE = timedelta(minutes=5)
DELIVERY_BATCH = 25


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


# ---------- preferences ----------

async def get_preferences(org_id: str, user_id: str, role: str) -> dict[str, bool]:
    row = await db.notification_prefs.find_one({'org_id': org_id, 'user_id': user_id}, {'_id': 0, 'prefs': 1}) or {}
    stored = row.get('prefs') or {}
    return {key: bool(stored.get(key, PREFERENCES[key][3])) for key in allowed_preferences(role)}


async def set_preferences(org_id: str, user_id: str, role: str, updates: dict[str, bool]) -> dict[str, bool]:
    allowed = set(allowed_preferences(role))
    changes = {f'prefs.{key}': bool(value) for key, value in updates.items() if key in allowed}
    if changes:
        await db.notification_prefs.update_one({'org_id': org_id, 'user_id': user_id}, {'$set': {**changes, 'updated_at': utcnow().isoformat()}}, upsert=True)
    return await get_preferences(org_id, user_id, role)


async def members(org_id: str) -> list[dict]:
    rows = await db.memberships.find({'org_id': org_id}, {'_id': 0, 'user_id': 1, 'role': 1}).to_list(500)
    users = await db.users.find({'id': {'$in': [r['user_id'] for r in rows]}}, {'_id': 0, 'id': 1, 'email': 1, 'name': 1}).to_list(500)
    by_id = {u['id']: u for u in users}
    return [{'user_id': r['user_id'], 'role': r['role'], 'email': by_id[r['user_id']]['email'], 'name': by_id[r['user_id']].get('name', '')}
            for r in rows if r['user_id'] in by_id]


async def recipients(org_id: str, category: str, *, exclude_user_id: str | None = None) -> list[dict]:
    """Members who should get `category`, by role and (for configurable categories) preference."""
    roles = ESSENTIAL.get(category) or PREFERENCES[category][2]
    chosen = []
    for member in await members(org_id):
        if member['role'] not in roles or member['user_id'] == exclude_user_id:
            continue
        if category in PREFERENCES and not (await get_preferences(org_id, member['user_id'], member['role'])).get(category):
            continue
        chosen.append(member)
    return chosen


# ---------- in-app ----------

async def notify_members(org_id: str, category: str, title: str, detail: str, link: str, *, exclude_user_id: str | None = None,
                         dedupe: str | None = None, now: datetime | None = None) -> int:
    created = 0
    at = (now or utcnow()).isoformat()
    for member in await recipients(org_id, category, exclude_user_id=exclude_user_id):
        row = {'id': str(uuid.uuid4()), 'org_id': org_id, 'channel': 'in_app', 'user_id': member['user_id'], 'category': category,
               'title': title[:120], 'detail': detail[:240], 'link': link if link.startswith('/app/') else '/app/overview', 'read': False, 'created_at': at}
        if dedupe:
            row['dedupe_key'] = f'in_app:{dedupe}:{member["user_id"]}'  # never collides with an email's key
        try:
            await db.notifications.insert_one(row)
            created += 1
        except DuplicateKeyError:
            pass
    return created


async def safe_notify_members(*args, **kwargs) -> None:
    """For request handlers: a notification problem must never fail the user's action."""
    try:
        await notify_members(*args, **kwargs)
    except Exception:  # noqa: BLE001 - logged and swallowed by design
        logger.exception('In-app notification failed')


# ---------- unsubscribe ----------

async def subscription_token(org_id: str, category: str, email: str, *, user_id: str | None = None) -> str:
    email = email.lower()
    row = await db.email_subscriptions.find_one_and_update(
        {'org_id': org_id, 'category': category, 'email': email},
        {'$setOnInsert': {'token': secrets.token_urlsafe(24), 'unsubscribed': False, 'user_id': user_id, 'created_at': utcnow().isoformat()}},
        upsert=True, return_document=ReturnDocument.AFTER, projection={'_id': 0, 'token': 1},
    )
    return row['token']


async def is_unsubscribed(org_id: str, category: str, email: str) -> bool:
    row = await db.email_subscriptions.find_one({'org_id': org_id, 'category': category, 'email': email.lower()}, {'_id': 0, 'unsubscribed': 1})
    return bool(row and row.get('unsubscribed'))


async def unsubscribed_emails(org_id: str, category: str) -> set[str]:
    rows = await db.email_subscriptions.find({'org_id': org_id, 'category': category, 'unsubscribed': True}, {'_id': 0, 'email': 1}).to_list(None)
    return {row['email'] for row in rows}


# ---------- email outbox ----------

async def enqueue_email(org_id: str, *, kind: str, category: str, to: str, subject: str, html: str, dedupe_key: str,
                        from_name: str | None = None, automation: str | None = None, user_id: str | None = None,
                        meta: dict | None = None, now: datetime | None = None) -> str | None:
    """Queue one email. Returns its id, or None when this dedupe key was already queued or sent."""
    at = now or utcnow()
    row = {
        'id': str(uuid.uuid4()), 'org_id': org_id, 'channel': 'email', 'kind': kind, 'category': category, 'automation': automation,
        'to': to.lower(), 'user_id': user_id, 'subject': subject, 'html': html, 'from_name': from_name, 'meta': meta or {},
        'status': 'queued', 'attempts': 0, 'next_attempt_at': at, 'last_error': None, 'provider_id': None,
        'dedupe_key': dedupe_key, 'created_at': at.isoformat(), 'sent_at': None,
    }
    try:
        await db.notifications.insert_one(row)
    except DuplicateKeyError:
        return None
    return row['id']


async def enqueue_whatsapp(org_id: str, *, kind: str, category: str, to: str, summary: str, params: list[str], button: str, dedupe_key: str,
                           automation: str | None = None, meta: dict | None = None, now: datetime | None = None) -> str | None:
    """Queue one WhatsApp template message. Returns its id, or None when this dedupe key was already queued or sent."""
    at = now or utcnow()
    row = {
        'id': str(uuid.uuid4()), 'org_id': org_id, 'channel': 'whatsapp', 'kind': kind, 'category': category, 'automation': automation,
        'to': to, 'user_id': None, 'subject': summary, 'template': whatsapp.TEMPLATE_NAME, 'language': whatsapp.TEMPLATE_LANGUAGE,
        'params': params, 'button': button, 'meta': meta or {}, 'month': whatsapp.month_key(at),
        'status': 'queued', 'attempts': 0, 'next_attempt_at': at, 'last_error': None, 'provider_id': None, 'wa_status': None,
        'dedupe_key': dedupe_key, 'created_at': at.isoformat(), 'sent_at': None,
    }
    try:
        await db.notifications.insert_one(row)
    except DuplicateKeyError:
        return None
    return row['id']


async def _whatsapp_still_wanted(row: dict) -> str | None:
    if not await whatsapp.ready(row['org_id']):
        return 'WhatsApp was disconnected before sending'
    customer_id = (row.get('meta') or {}).get('customer_id')
    customer = await db.customers.find_one({'id': customer_id, 'org_id': row['org_id']}, {'_id': 0, 'whatsapp_ok': 1, 'phone': 1}) if customer_id else None
    if not customer or not customer.get('whatsapp_ok'):
        return 'Customer no longer agrees to WhatsApp messages'
    if whatsapp.phone_to(customer.get('phone', '')) != row['to']:
        return "Customer's mobile number changed before sending"
    return None


async def _still_wanted(row: dict) -> str | None:
    """Reason to skip, or None when the message should still go out."""
    if row.get('org_id') and row['category'] not in ('billing', 'support') and await db.organizations.find_one({'id': row['org_id'], 'suspension': {'$ne': None}}, {'_id': 1}):
        return 'Business is suspended'
    if row.get('automation'):
        job = await db.automation_jobs.find_one({'org_id': row['org_id'], 'key': row['automation']}, {'_id': 0, 'enabled': 1})
        if not (job and job.get('enabled')):
            return 'Automation was switched off before sending'
    if row.get('channel') == 'whatsapp':
        reason = await _whatsapp_still_wanted(row)
        if reason:
            return reason
    elif row['category'] in CUSTOMER_CATEGORIES and await is_unsubscribed(row['org_id'], row['category'], row['to']):
        return 'Recipient unsubscribed'
    if row['category'] in PREFERENCES and row.get('user_id'):
        member = await db.memberships.find_one({'org_id': row['org_id'], 'user_id': row['user_id']}, {'_id': 0, 'role': 1})
        if not member or not (await get_preferences(row['org_id'], row['user_id'], member['role'])).get(row['category']):
            return 'Recipient turned this email off'
    invoice_id = (row.get('meta') or {}).get('invoice_id')
    if invoice_id and not (row.get('meta') or {}).get('allow_paid'):
        invoice = await db.invoices.find_one({'id': invoice_id, 'org_id': row['org_id']}, {'_id': 0, 'status': 1, 'total_paise': 1, 'paid_paise': 1, 'due_date': 1})
        if not invoice or resolved_status(invoice, today_ist()) in ('paid', 'draft'):
            return 'Invoice was paid before sending'
    return None


async def _after_sent(row: dict, now: datetime) -> None:
    meta = row.get('meta') or {}
    if row['kind'] == 'payment_reminder' and meta.get('invoice_id'):
        on_whatsapp = row.get('channel') == 'whatsapp'
        # A WhatsApp reminder's history entry shares the message's id, so a later "failed" receipt can remove it.
        if meta.get('by_user_id'):  # "Email it now" from the Payment reminders page
            note, by = f'Emailed from MAXIMUMOS by {meta.get("by_name") or "a team member"}'[:240], meta['by_user_id']
        else:
            note, by = f'Automatic {"WhatsApp" if on_whatsapp else "email"} ({meta.get("stage_label", "reminder")})', 'automation'
        reminder = {'id': row['id'] if on_whatsapp else str(uuid.uuid4()), 'sent_on': today_ist().isoformat(), 'channel': 'whatsapp' if on_whatsapp else 'email',
                    'note': note, 'by_user_id': by, 'at': now.isoformat()}
        await db.invoices.update_one({'id': meta['invoice_id'], 'org_id': row['org_id']}, {'$push': {'reminders': reminder}})


async def _failed_for_good(row: dict, error: str, now: datetime) -> None:
    if row['category'] not in CUSTOMER_CATEGORIES:
        return
    if row.get('channel') == 'whatsapp':
        await safe_notify_members(row['org_id'], 'system', 'WhatsApp reminder failed',
                                  f'Could not send WhatsApp to {whatsapp.masked(row["to"])} ({row["subject"][:80]}). {error}'[:240],
                                  '/app/automations', dedupe=f'failed:{row["id"]}', now=now)
        return
    await safe_notify_members(row['org_id'], 'system', 'Reminder email failed',
                              f'Could not email {row["to"]} ({row["subject"][:80]}). Check the address. {error}'[:240],
                              '/app/automations', dedupe=f'failed:{row["id"]}', now=now)


async def deliver_one(row: dict, now: datetime) -> str:
    skip = await _still_wanted(row)
    if skip:
        await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'skipped', 'last_error': skip, 'claimed_until': None}})
        return 'skipped'
    if row.get('channel') == 'whatsapp':
        return await _deliver_whatsapp(row, now)
    try:
        provider_id = await send_email(to=row['to'], subject=row['subject'], html=row['html'], from_name=row.get('from_name'))
    except ValueError as exc:  # failed our content-safety checks: retrying cannot help
        await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'failed', 'last_error': f'Blocked by safety check: {exc}'[:300], 'claimed_until': None}})
        await _failed_for_good(row, 'Blocked by a safety check.', now)
        return 'failed'
    except HTTPException as exc:
        error = str(exc.detail)
        if row['attempts'] >= MAX_ATTEMPTS:
            await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'failed', 'last_error': error, 'claimed_until': None}})
            await _failed_for_good(row, 'Gave up after 4 attempts.', now)
            return 'failed'
        retry_at = now + RETRY_AFTER[row['attempts'] - 1]
        await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'queued', 'last_error': error, 'next_attempt_at': retry_at, 'claimed_until': None}})
        return 'retry'
    await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'sent', 'provider_id': provider_id, 'sent_at': now.isoformat(), 'last_error': None, 'claimed_until': None}})
    await _after_sent(row, now)
    return 'sent'


async def _deliver_whatsapp(row: dict, now: datetime) -> str:
    try:
        provider_id = await whatsapp.send(row)
    except whatsapp.WhatsAppError as exc:
        error = str(exc)[:300]
        if exc.permanent or row['attempts'] >= MAX_ATTEMPTS:
            await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'failed', 'last_error': error, 'claimed_until': None}})
            await _failed_for_good(row, error if exc.permanent else 'Gave up after 4 attempts.', now)
            return 'failed'
        retry_at = now + RETRY_AFTER[row['attempts'] - 1]
        await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'queued', 'last_error': error, 'next_attempt_at': retry_at, 'claimed_until': None}})
        return 'retry'
    await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'sent', 'provider_id': provider_id, 'wa_status': 'sent', 'sent_at': now.isoformat(),
                                                                    'last_error': None, 'claimed_until': None}})
    await _after_sent(row, now)
    return 'sent'


async def deliver_due(now: datetime | None = None, *, limit: int = DELIVERY_BATCH) -> dict[str, int]:
    """Send queued emails and WhatsApp messages whose time has come. Each row is claimed atomically, so two workers never send the same email."""
    now = now or utcnow()
    counts: dict[str, int] = {}
    due = {'$or': [{'status': 'queued', 'next_attempt_at': {'$lte': now}}, {'status': 'sending', 'claimed_until': {'$lt': now}}]}
    candidates = await db.notifications.find({'channel': {'$in': ['email', 'whatsapp']}, **due}, {'_id': 0, 'id': 1}).sort('next_attempt_at', 1).limit(limit).to_list(limit)
    for candidate in candidates:
        # Conditional update = atomic claim: only one worker can move this row to 'sending'.
        claimed = await db.notifications.update_one({'id': candidate['id'], **due},
                                                    {'$set': {'status': 'sending', 'claimed_until': now + CLAIM_LEASE}, '$inc': {'attempts': 1}})
        if not claimed.modified_count:
            continue
        row = await db.notifications.find_one({'id': candidate['id']}, {'_id': 0})
        if row['attempts'] > MAX_ATTEMPTS:  # a send that keeps crashing mid-way must not loop forever
            await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'failed', 'last_error': 'Stopped after repeated delivery errors', 'claimed_until': None}})
            counts['failed'] = counts.get('failed', 0) + 1
            continue
        try:
            outcome = await deliver_one(row, now)
        except Exception:  # noqa: BLE001 - keep the batch going; the lease lets a later tick retry
            logger.exception('Delivery crashed for %s', row['id'])
            outcome = 'error'
        counts[outcome] = counts.get(outcome, 0) + 1
    return counts
