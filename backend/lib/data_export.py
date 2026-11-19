"""Data downloads (DPDP Act: a person's right to access their data; a business's right to take its data away).

business_export: everything a business keeps in MAXIMUMOS (owners and admins).
personal_export: what MAXIMUMOS holds about the signed-in person, across all their businesses.
Both are plain JSON. Secrets are never included: password hashes, session and payment-link tokens,
admin-only notes, and other people's private data (other members' chats and notifications).
"""

from datetime import datetime, timezone

from lib.db import db

LIMIT = 100_000  # per collection; far above any real business today, and the download says if it was reached
SECRET_FIELDS = {'_id', 'password_hash', 'token_hash', 'pay_token', 'csrf_hash', 'mfa_secret', 'mfa_pending_secret', 'recovery_hashes', 'token', 'webauthn_handle'}


def _clean(doc: dict) -> dict:
    return {k: v for k, v in doc.items() if k not in SECRET_FIELDS}


async def _all(collection: str, query: dict, sort: str | None = None) -> list[dict]:
    cursor = db[collection].find(query, {'_id': 0})
    if sort:
        cursor = cursor.sort(sort, 1)
    return [_clean(d) for d in await cursor.limit(LIMIT).to_list(LIMIT)]


async def business_export(org_id: str, by: dict) -> dict:
    org = _clean(await db.organizations.find_one({'id': org_id}, {'_id': 0}) or {})
    members = await db.memberships.find({'org_id': org_id}, {'_id': 0}).to_list(500)
    people = {u['id']: u for u in await db.users.find({'id': {'$in': [m['user_id'] for m in members]}}, {'_id': 0, 'id': 1, 'name': 1, 'email': 1}).to_list(500)}
    tickets = await _all('support_tickets', {'org_id': org_id}, 'created_at')
    for ticket in tickets:  # support's internal notes stay internal
        ticket['messages'] = [m for m in ticket.get('messages', []) if not m.get('internal')]
        ticket.pop('assigned_to', None)
    sections = {
        'business': {k: v for k, v in org.items() if k not in ('suspension',)},
        'team': [{'name': people.get(m['user_id'], {}).get('name', ''), 'email': people.get(m['user_id'], {}).get('email', ''), 'role': m['role'],
                  'joined': m.get('created_at')} for m in members],
        'customers': await _all('customers', {'org_id': org_id}, 'created_at'),
        'invoices': await _all('invoices', {'org_id': org_id}, 'issue_date'),
        'expenses': await _all('expenses', {'org_id': org_id}, 'date'),
        'payment_claims': await _all('payment_claims', {'org_id': org_id}, 'created_at'),
        'payment_settings': await _all('payment_settings', {'org_id': org_id}),
        'automations': await _all('automation_jobs', {'org_id': org_id}),
        'subscription_bills': await _all('platform_bills', {'org_id': org_id}, 'issued_at'),
        'support_tickets': tickets,
        'activity_log': await _all('audit_logs', {'org_id': org_id}, 'at'),
    }
    return _wrap('business', sections, by)


async def personal_export(user: dict) -> dict:
    profile = _clean(await db.users.find_one({'id': user['id']}, {'_id': 0}) or {})
    profile.pop('org_id', None)
    memberships = await db.memberships.find({'user_id': user['id']}, {'_id': 0}).to_list(500)
    orgs = {o['id']: o['name'] for o in await db.organizations.find({'id': {'$in': [m['org_id'] for m in memberships]}}, {'_id': 0, 'id': 1, 'name': 1}).to_list(500)}
    tickets = await _all('support_tickets', {'user_id': user['id']}, 'created_at')
    for ticket in tickets:
        ticket['messages'] = [m for m in ticket.get('messages', []) if not m.get('internal')]
        ticket.pop('assigned_to', None)
    sections = {
        'profile': profile,
        'businesses': [{'business': orgs.get(m['org_id'], ''), 'role': m['role'], 'joined': m.get('created_at')} for m in memberships],
        'ai_assistant_messages': await _all('ai_messages', {'user_id': user['id']}, 'at'),
        'notifications': [n for n in await _all('notifications', {'user_id': user['id'], 'channel': 'in_app'}, 'created_at')],
        'activity': await _all('audit_logs', {'user_id': user['id']}, 'at'),
        'support_tickets': tickets,
        'passkeys': [{k: p.get(k) for k in ('name', 'device', 'synced', 'created_at', 'created_ip', 'last_used_at')}
                     for p in await db.passkeys.find({'user_id': user['id']}, {'_id': 0}).to_list(50)],
    }
    return _wrap('personal', sections, user)


def _wrap(kind: str, sections: dict, by: dict) -> dict:
    truncated = [name for name, rows in sections.items() if isinstance(rows, list) and len(rows) >= LIMIT]
    return {
        'export': kind, 'format': 1, 'created_at': datetime.now(timezone.utc).isoformat(), 'requested_by': by.get('email', ''),
        'note': 'Money is in paise (100 paise = ₹1). Dates are ISO 8601. ' + (f'Very large lists were cut at {LIMIT} rows: {", ".join(truncated)}. Ask support for the rest.' if truncated else ''),
        **sections,
    }
