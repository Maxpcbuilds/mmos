"""Shared Mongo handle — import `client`/`db` from here (server.py, routers, seed.py)."""

import logging
import os
import secrets
import uuid
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ASCENDING, DESCENDING, IndexModel

load_dotenv(Path(__file__).parent.parent / ".env")

mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url, tz_aware=True, serverSelectionTimeoutMS=10000)
db = client[os.environ["DB_NAME"]]
# Lists sent to the browser stop here (newest first). Totals, reports and the AI never use a capped list:
# they read every matching row with to_list(None).
LIST_LIMIT = 10_000

logger = logging.getLogger(__name__)

# One entry per collection: every field a route filters, sorts, or dedupes on. Applied by ensure_indexes() at startup.
INDEXES: dict[str, list[IndexModel]] = {
    "status_checks": [IndexModel([("timestamp", DESCENDING)], name="timestamp_desc")],
    "users": [IndexModel([("email", ASCENDING)], name="email_unique", unique=True), IndexModel([("id", ASCENDING)], name="id_unique", unique=True)],
    "organizations": [IndexModel([("id", ASCENDING)], name="id_unique", unique=True)],
    "customers": [
        IndexModel([("id", ASCENDING)], name="id_unique", unique=True),
        IndexModel([("org_id", ASCENDING), ("created_at", DESCENDING)], name="org_created"),
        IndexModel([('org_id', ASCENDING), ('id', ASCENDING)], name='org_id'),
    ],
    'invoices': [
        IndexModel([('id', ASCENDING)], name='id_unique', unique=True),
        IndexModel([('org_id', ASCENDING), ('issue_date', DESCENDING)], name='org_issue_date'),
        IndexModel([('org_id', ASCENDING), ('customer_id', ASCENDING), ('issue_date', DESCENDING)], name='org_customer_issue_date'),
        IndexModel([('org_id', ASCENDING), ('number', ASCENDING)], name='org_number_unique', unique=True),
        IndexModel([('pay_token', ASCENDING)], name='pay_token_unique', unique=True, sparse=True),
    ],
    'invoice_counters': [IndexModel([('org_id', ASCENDING), ('fy', ASCENDING)], name='org_fy_unique', unique=True)],
    'expenses': [
        IndexModel([('id', ASCENDING)], name='id_unique', unique=True),
        IndexModel([('org_id', ASCENDING), ('date', DESCENDING)], name='org_date'),
    ],
    "login_attempts": [
        IndexModel([("email", ASCENDING), ("client_ip", ASCENDING), ("at", DESCENDING)], name="email_client_ip_at"),
        IndexModel([("email", ASCENDING), ("at", DESCENDING)], name="email_at"),  # the per-account cap across addresses
        IndexModel([("at", ASCENDING)], name="at_ttl", expireAfterSeconds=86400),
    ],
    "audit_logs": [IndexModel([("org_id", ASCENDING), ("at", DESCENDING)], name="org_at")],
    "password_resets": [
        IndexModel([("token_hash", ASCENDING)], name="token_unique", unique=True),
        IndexModel([("expires_at", ASCENDING)], name="expires_ttl", expireAfterSeconds=0),
        IndexModel([('user_id', ASCENDING), ('kind', ASCENDING), ('created_at', DESCENDING)], name='user_kind_created'),
    ],
    'memberships': [IndexModel([('id', ASCENDING)], unique=True, name='id_unique'), IndexModel([('org_id', ASCENDING), ('user_id', ASCENDING)], unique=True, name='org_user_unique'), IndexModel([('user_id', ASCENDING)], name='user')],
    'sessions': [IndexModel([('token_hash', ASCENDING)], unique=True, name='token_unique'), IndexModel([('expires_at', ASCENDING)], expireAfterSeconds=0, name='expiry'), IndexModel([('user_id', ASCENDING), ('org_id', ASCENDING)], name='user_org')],
    'invitations': [IndexModel([('id', ASCENDING)], unique=True, name='id_unique'), IndexModel([('token_hash', ASCENDING)], unique=True, name='token_unique'), IndexModel([('org_id', ASCENDING), ('status', ASCENDING), ('expires_at', ASCENDING)], name='org_status_expiry'), IndexModel([('expires_at', ASCENDING)], expireAfterSeconds=0, name='expiry')],
    'subscriptions': [
        IndexModel([('org_id', ASCENDING)], unique=True, name='org_unique'),
        IndexModel([('trial.started_by', ASCENDING)], name='trial_started_by', sparse=True),
        IndexModel([('autopay.gateway_subscription_id', ASCENDING)], name='autopay_gateway_id', sparse=True),
        IndexModel([('switch.gateway_subscription_id', ASCENDING)], name='switch_gateway_id', sparse=True),
    ],
    'platform_bills': [
        IndexModel([('id', ASCENDING)], unique=True, name='id_unique'),
        IndexModel([('source_key', ASCENDING)], unique=True, name='source_unique'),
        IndexModel([('org_id', ASCENDING), ('issued_at', DESCENDING)], name='org_issued'),
    ],
    'platform_counters': [IndexModel([('series', ASCENDING), ('fy', ASCENDING)], unique=True, name='series_fy_unique')],
    'platform_admins': [IndexModel([('user_id', ASCENDING)], unique=True, name='user_unique')],
    'admin_sessions': [
        IndexModel([('token_hash', ASCENDING)], unique=True, name='token_unique'),
        IndexModel([('expires_at', ASCENDING)], expireAfterSeconds=0, name='expiry'),
        IndexModel([('user_id', ASCENDING)], name='user'),
    ],
    'admin_pending': [
        IndexModel([('token_hash', ASCENDING)], unique=True, name='token_unique'),
        IndexModel([('expires_at', ASCENDING)], expireAfterSeconds=0, name='expiry'),
    ],
    # Passkeys (lib/passkeys.py): one row per passkey; challenges are single-use and gone after 5 minutes.
    'passkeys': [IndexModel([('id', ASCENDING)], unique=True, name='id_unique'),
                 IndexModel([('credential_id', ASCENDING)], unique=True, name='credential_unique'),
                 IndexModel([('user_id', ASCENDING)], name='user')],
    'webauthn_challenges': [IndexModel([('challenge_hash', ASCENDING)], unique=True, name='challenge_unique'),
                            IndexModel([('expires_at', ASCENDING)], expireAfterSeconds=0, name='expiry')],
    'mfa_pending': [  # business accounts' two-step sign-in, between the password and the code (lib/user_mfa.py)
        IndexModel([('token_hash', ASCENDING)], unique=True, name='token_unique'),
        IndexModel([('expires_at', ASCENDING)], expireAfterSeconds=0, name='expiry'),
    ],
    'admin_audit': [
        IndexModel([('id', ASCENDING)], unique=True, name='id_unique'),
        IndexModel([('at', DESCENDING)], name='at'),
        IndexModel([('org_id', ASCENDING), ('at', DESCENDING)], name='org_at'),
    ],
    'admin_access_grants': [IndexModel([('admin_user_id', ASCENDING), ('org_id', ASCENDING), ('expires_at', DESCENDING)], name='admin_org_expiry')],
    'support_tickets': [
        IndexModel([('id', ASCENDING)], unique=True, name='id_unique'),
        IndexModel([('number', ASCENDING)], unique=True, name='number_unique'),
        IndexModel([('org_id', ASCENDING), ('updated_at', DESCENDING)], name='org_updated'),
        IndexModel([('status', ASCENDING), ('updated_at', DESCENDING)], name='status_updated'),
    ],
    'billing_tasks': [
        IndexModel([('id', ASCENDING)], unique=True, name='id_unique'),
        IndexModel([('dedupe_key', ASCENDING)], unique=True, name='dedupe_unique'),
        IndexModel([('status', ASCENDING), ('next_attempt_at', ASCENDING)], name='status_due'),
    ],
    'billing_events': [
        IndexModel([('event_id', ASCENDING)], unique=True, name='event_unique'),
        IndexModel([('received_at', ASCENDING)], expireAfterSeconds=180 * 86400, name='received_ttl'),
    ],
    'ai_usage': [
        IndexModel([('org_id', ASCENDING), ('at', DESCENDING)], name='org_at'),
        IndexModel([('org_id', ASCENDING), ('period', ASCENDING)], name='org_period'),
    ],
    'ai_usage_counters': [IndexModel([('org_id', ASCENDING), ('period', ASCENDING)], unique=True, name='org_period_unique')],
    'ai_messages': [
        IndexModel([('id', ASCENDING)], unique=True, name='id_unique'),
        IndexModel([('org_id', ASCENDING), ('user_id', ASCENDING), ('at', DESCENDING)], name='org_user_at'),
    ],
    'rate_limits': [IndexModel([('expires_at', ASCENDING)], expireAfterSeconds=0, name='expiry')],
    # Phase 10: backup runs and restore drills (lib/backups.py); server errors for the admin console (lib/http_security.py).
    'backup_runs': [IndexModel([('kind', ASCENDING), ('started_at', DESCENDING)], name='kind_started'),
                    IndexModel([('expires_at', ASCENDING)], expireAfterSeconds=0, name='expiry')],
    'error_log': [IndexModel([('at', DESCENDING)], name='at'), IndexModel([('expires_at', ASCENDING)], expireAfterSeconds=0, name='expiry')],
    # Phase 8: one collection is the email outbox + delivery log and the in-app inbox (lib/notify.py).
    'notifications': [
        IndexModel([('id', ASCENDING)], unique=True, name='id_unique'),
        IndexModel([('dedupe_key', ASCENDING)], unique=True, sparse=True, name='dedupe_unique'),
        IndexModel([('channel', ASCENDING), ('status', ASCENDING), ('next_attempt_at', ASCENDING)], name='outbox'),
        IndexModel([('org_id', ASCENDING), ('user_id', ASCENDING), ('channel', ASCENDING), ('created_at', DESCENDING)], name='inbox'),
        IndexModel([('org_id', ASCENDING), ('channel', ASCENDING), ('automation', ASCENDING), ('created_at', DESCENDING)], name='org_delivery_log'),
        # WhatsApp: delivery receipts find their message by Meta's id; the monthly allowance counts by month.
        IndexModel([('provider_id', ASCENDING)], sparse=True, name='provider_id'),
        IndexModel([('org_id', ASCENDING), ('channel', ASCENDING), ('month', ASCENDING), ('status', ASCENDING)], name='org_channel_month'),
    ],
    'notification_prefs': [IndexModel([('org_id', ASCENDING), ('user_id', ASCENDING)], unique=True, name='org_user_unique')],
    'email_subscriptions': [
        IndexModel([('token', ASCENDING)], unique=True, name='token_unique'),
        IndexModel([('org_id', ASCENDING), ('category', ASCENDING), ('email', ASCENDING)], unique=True, name='org_category_email_unique'),
    ],
    'automation_jobs': [IndexModel([('org_id', ASCENDING), ('key', ASCENDING)], unique=True, name='org_key_unique')],
    'automation_runs': [
        IndexModel([('org_id', ASCENDING), ('job', ASCENDING), ('period', ASCENDING)], unique=True, name='org_job_period_unique'),
        IndexModel([('org_id', ASCENDING), ('started_at', DESCENDING)], name='org_started'),
    ],
    'scheduler_runs': [IndexModel([('finished_at', ASCENDING)], expireAfterSeconds=60 * 86400, name='finished_ttl')],
    # Getting paid (lib/payments.py)
    'payment_settings': [IndexModel([('org_id', ASCENDING)], unique=True, name='org_unique')],
    'online_accounts': [IndexModel([('org_id', ASCENDING)], unique=True, name='org_unique')],
    # WhatsApp reminders (lib/whatsapp.py): one connected number per business, and a number belongs to one business.
    'whatsapp_accounts': [IndexModel([('org_id', ASCENDING)], unique=True, name='org_unique'),
                          IndexModel([('phone_number_id', ASCENDING)], unique=True, name='phone_number_unique'),
                          IndexModel([('waba_id', ASCENDING)], name='waba')],
    'payment_claims': [
        IndexModel([('id', ASCENDING)], unique=True, name='id_unique'),
        IndexModel([('org_id', ASCENDING), ('created_at', DESCENDING)], name='org_created'),
        IndexModel([('org_id', ASCENDING), ('invoice_id', ASCENDING), ('status', ASCENDING)], name='org_invoice_status'),
    ],
    'online_orders': [
        IndexModel([('order_id', ASCENDING)], unique=True, name='order_unique'),
        IndexModel([('status', ASCENDING), ('created_at', ASCENDING)], name='status_created'),
    ],
    'online_payments': [
        IndexModel([('payment_id', ASCENDING)], unique=True, name='payment_unique'),
        IndexModel([('transfer_status', ASCENDING), ('transfer_attempts', ASCENDING)], name='transfer_retry'),
    ],
}


async def ensure_indexes() -> None:
    for collection, models in INDEXES.items():
        await db[collection].create_indexes(models)


async def transaction(callback):
    async with await client.start_session() as session:
        return await session.with_transaction(callback)


async def initialize_database():
    hello = await db.command('hello')
    if not hello.get('setName') and hello.get('msg') != 'isdbgrid':
        raise RuntimeError('MongoDB replica set required. See ops/mongodb-replica.md')
    await ensure_indexes()
    # Additive, idempotent legacy migration; never re-grants a removed membership.
    async for user in db.users.find({'memberships_migrated': {'$ne': True}, 'org_id': {'$exists': True}}):
        async def migrate(session, user=user):
            if not await db.organizations.find_one({'id': user['org_id']}, session=session):
                raise RuntimeError('Legacy user has no organization; repair before migration')
            await db.memberships.update_one({'org_id': user['org_id'], 'user_id': user['id']}, {'$setOnInsert': {'id': str(uuid.uuid4()), 'role': 'owner', 'created_at': datetime.now(timezone.utc).isoformat()}}, upsert=True, session=session)
            await db.users.update_one({'id': user['id']}, {'$set': {'memberships_migrated': True}}, session=session)
        await transaction(migrate)
    async for org in db.organizations.find({}):
        defaults = {
            key: value for key, value in {'currency': 'INR', 'timezone': 'Asia/Kolkata', 'plan': 'free'}.items()
            if key not in org
        }
        if defaults:
            await db.organizations.update_one({'id': org['id']}, {'$set': defaults})
        await db.subscriptions.update_one({'org_id': org['id']}, {'$setOnInsert': {'id': str(uuid.uuid4()), 'plan': 'free', 'status': 'active', 'currency': 'INR', 'gateway': None, 'current_period_end': None, 'cancel_at_period_end': False}}, upsert=True)
    # Every sent invoice gets a payment-page token (additive, idempotent).
    async for invoice in db.invoices.find({'status': {'$ne': 'draft'}, 'pay_token': {'$exists': False}}, {'_id': 0, 'id': 1}):
        await db.invoices.update_one({'id': invoice['id'], 'pay_token': {'$exists': False}}, {'$set': {'pay_token': secrets.token_urlsafe(18)}})
    # Database-level checks complement Pydantic. Do not claim full accounting schemas yet.
    specs = {
        'users': {'id': 'string', 'email': 'string', 'password_hash': 'string'},
        'organizations': {'id': 'string', 'name': 'string', 'owner_user_id': 'string'},
        'memberships': {'id': 'string', 'org_id': 'string', 'user_id': 'string', 'role': 'string'},
        'customers': {'id': 'string', 'org_id': 'string', 'name': 'string'},
        'invoices': {'id': 'string', 'org_id': 'string', 'number': 'string', 'customer_id': 'string', 'total_paise': ['int', 'long']},
        'expenses': {'id': 'string', 'org_id': 'string', 'vendor': 'string', 'amount_paise': ['int', 'long']},
        'sessions': {'token_hash': 'string', 'user_id': 'string', 'org_id': 'string', 'csrf_hash': 'string', 'expires_at': 'date'},
        'passkeys': {'id': 'string', 'user_id': 'string', 'credential_id': 'string', 'public_key': 'string', 'sign_count': ['int', 'long']},
        'invitations': {'id': 'string', 'org_id': 'string', 'email': 'string', 'role': 'string', 'expires_at': 'date'},
        'subscriptions': {'org_id': 'string', 'plan': 'string', 'status': 'string'},
        'audit_logs': {'org_id': 'string', 'action': 'string', 'at': 'string'},
        'ai_usage': {'org_id': 'string', 'user_id': 'string', 'period': 'string', 'input_tokens': ['int', 'long'], 'output_tokens': ['int', 'long'], 'cost_micros_inr': ['int', 'long']},
        'ai_usage_counters': {'org_id': 'string', 'period': 'string', 'requests': ['int', 'long']},
        'ai_messages': {'id': 'string', 'org_id': 'string', 'user_id': 'string', 'author': 'string', 'text': 'string'},
        'notifications': {'id': 'string', 'org_id': 'string', 'channel': 'string', 'created_at': 'string'},
        'automation_jobs': {'org_id': 'string', 'key': 'string', 'enabled': 'bool'},
        'whatsapp_accounts': {'org_id': 'string', 'phone_number_id': 'string', 'waba_id': 'string', 'token_sealed': 'string', 'status': 'string'},
        'email_subscriptions': {'org_id': 'string', 'category': 'string', 'email': 'string', 'token': 'string'},
        'payment_claims': {'id': 'string', 'org_id': 'string', 'invoice_id': 'string', 'amount_paise': ['int', 'long'], 'status': 'string'},
        'online_payments': {'payment_id': 'string', 'org_id': 'string', 'invoice_id': 'string', 'amount_paise': ['int', 'long']},
        'platform_bills': {'id': 'string', 'org_id': 'string', 'source_key': 'string', 'kind': 'string', 'number': 'string', 'total_paise': ['int', 'long']},
        'billing_tasks': {'id': 'string', 'org_id': 'string', 'kind': 'string', 'dedupe_key': 'string', 'status': 'string'},
        'platform_admins': {'user_id': 'string', 'role': 'string', 'active': 'bool'},
        'admin_audit': {'id': 'string', 'action': 'string', 'at': 'string'},
        'support_tickets': {'id': 'string', 'number': 'string', 'org_id': 'string', 'user_id': 'string', 'subject': 'string', 'status': 'string'},
    }
    for collection, fields in specs.items():
        properties = {key: {'bsonType': kind} for key, kind in fields.items()}
        if 'role' in fields:
            properties['role']['enum'] = ['owner', 'admin', 'staff', 'accountant']
        await db.command('collMod', collection, validator={'$jsonSchema': {'bsonType': 'object', 'required': list(fields), 'properties': properties}}, validationLevel='strict', validationAction='error')
