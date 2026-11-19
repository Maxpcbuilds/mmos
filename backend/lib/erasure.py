"""Honouring erasure requests (DPDP Act; Privacy Policy "Your rights"). Super admins run these from the admin
console after a privacy request; both are audit-logged and cannot be undone.

close_business: the business stops, autopay is cancelled, and personal data that no law requires us to keep
is deleted — customers and their contact details and notes, AI chats, email and in-app notifications,
unsubscribe records, payment (UPI/bank) settings, automations and every membership. Kept, because tax and
accounting law require it (see LEGAL retention): invoices, expenses, payments and claims, our bills to the
business, its subscription record and its activity log, until `retain_until` (8 years after the financial
year ends).

erase_user: one person's account is anonymised (name, email, password, consent IP) and removed from every
business; their AI chats, notifications, sign-in records and password-reset links are deleted. Refused while
they are the only owner of an open business — close the business or make someone else owner first.
"""

import secrets
from datetime import date, datetime, timezone

from lib import user_mfa
from lib.db import db

RETENTION_YEARS = 8


def retain_until(today: date) -> str:
    """End of the financial year (31 March) that contains `today`, plus RETENTION_YEARS."""
    fy_end_year = today.year + 1 if today.month > 3 else today.year
    return date(fy_end_year + RETENTION_YEARS, 3, 31).isoformat()


async def blocking_businesses(user_id: str) -> list[str]:
    """Open businesses where this person is the only owner (erasing them would orphan the business)."""
    owned = await db.memberships.find({'user_id': user_id, 'role': 'owner'}, {'_id': 0, 'org_id': 1}).to_list(None)
    names = []
    for row in owned:
        org = await db.organizations.find_one({'id': row['org_id']}, {'_id': 0, 'name': 1, 'closed': 1})
        if not org or org.get('closed'):
            continue
        if await db.memberships.count_documents({'org_id': row['org_id'], 'role': 'owner', 'user_id': {'$ne': user_id}}) == 0:
            names.append(org['name'])
    return names


async def close_business(org_id: str, *, by: str, reason: str, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    counts = {}
    for collection, query in (
        ('customers', {'org_id': org_id}),
        ('ai_messages', {'org_id': org_id}),
        ('notifications', {'org_id': org_id}),
        ('email_subscriptions', {'org_id': org_id}),
        ('payment_settings', {'org_id': org_id}),
        ('automation_jobs', {'org_id': org_id}),
        ('whatsapp_accounts', {'org_id': org_id}),
        ('invitations', {'org_id': org_id}),
        ('memberships', {'org_id': org_id}),
    ):
        counts[collection] = (await db[collection].delete_many(query)).deleted_count
    keep_until = retain_until(now.date())
    await db.organizations.update_one({'id': org_id}, {'$set': {
        'closed': {'at': now.isoformat(), 'by': by, 'reason': reason[:300], 'retain_until': keep_until},
        'suspension': {'at': now.isoformat(), 'by': by, 'reason': 'Closed and erased on request', 'message': 'This business was closed at its owner\'s request.'},
        'address': '', 'city': '',
    }})
    return {'deleted': counts, 'retain_until': keep_until}


async def erase_user(user_id: str, *, by: str, reason: str, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    user = await db.users.find_one({'id': user_id}, {'_id': 0, 'email': 1, 'consents': 1})
    counts = {
        'memberships': (await db.memberships.delete_many({'user_id': user_id})).deleted_count,
        'sessions': (await db.sessions.delete_many({'user_id': user_id})).deleted_count,
        'ai_messages': (await db.ai_messages.delete_many({'user_id': user_id})).deleted_count,
        'notifications': (await db.notifications.delete_many({'user_id': user_id})).deleted_count,
        'password_resets': (await db.password_resets.delete_many({'user_id': user_id})).deleted_count,
        'login_attempts': (await db.login_attempts.delete_many({'email': (user or {}).get('email', '')})).deleted_count,
        'mfa_pending': (await db.mfa_pending.delete_many({'user_id': user_id})).deleted_count,
        'passkeys': (await db.passkeys.delete_many({'user_id': user_id})).deleted_count,
    }
    await db.support_tickets.update_many({'user_id': user_id}, {'$set': {'requester_name': 'Erased user', 'requester_email': ''}})
    consents = [{k: v for k, v in c.items() if k != 'ip'} for c in (user or {}).get('consents', [])]  # keep only what was agreed and when
    await db.users.update_one({'id': user_id}, {
        '$set': {'name': 'Erased user', 'email': f'erased-{user_id[:12]}@erased.invalid', 'password_hash': '!erased-' + secrets.token_hex(8),
                 'email_verified': False, 'consents': consents, 'known_devices': [], 'webauthn_handle': None, 'erased': {'at': now.isoformat(), 'by': by, 'reason': reason[:300]},
                 'disabled': {'at': now.isoformat(), 'by': by, 'reason': 'Personal data erased on request'}, **user_mfa.CLEARED},
        '$inc': {'token_version': 1},
    })
    return {'deleted': counts}
