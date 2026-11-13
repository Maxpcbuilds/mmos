"""Support tickets between a business and MAXIMUMOS support (business side: routers/support.py,
admin side: routers/admin_support.py).

A ticket belongs to one business and is opened by one member. Owners and admins of that business see
all its tickets; other members see their own. Support replies reach the requester in the bell and by
email; internal notes are never shown to the business. SUPPORT_INBOX_EMAIL (optional) gets a copy of
every new ticket and customer reply so the team notices without watching the console.
"""

import logging
import os
import uuid
from datetime import datetime, timezone

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from lib import email_templates, notify
from lib.db import db
from lib.email import EMAIL_FROM_NAME
from lib.http_security import public_origin

logger = logging.getLogger(__name__)
CATEGORY_LABELS = {'question': 'Question', 'billing': 'Billing & plans', 'bug': 'Something is broken', 'feature': 'Feature request', 'account': 'Account & access', 'privacy': 'Privacy & my data'}
PUBLIC_FIELDS = ('id', 'number', 'subject', 'category', 'status', 'requester_name', 'created_at', 'updated_at', 'unread_by_customer')


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat()


async def next_number() -> str:
    counter = await db.platform_counters.find_one_and_update({'series': 'TICKET', 'fy': 'all'}, {'$inc': {'sequence': 1}}, upsert=True,
                                                             return_document=ReturnDocument.AFTER)
    return f'T-{counter["sequence"]:05d}'


def message(author: str, author_name: str, text: str, *, internal: bool = False) -> dict:
    return {'id': str(uuid.uuid4()), 'author': author, 'author_name': author_name[:80], 'text': text.strip(), 'at': utcnow(), 'internal': internal}


def for_customer(ticket: dict, *, with_messages: bool = True) -> dict:
    out = {k: ticket.get(k) for k in PUBLIC_FIELDS}
    out['messages'] = [m for m in ticket.get('messages', []) if not m.get('internal')] if with_messages else []
    return out


async def notify_user(org_id: str, user_id: str, title: str, detail: str, link: str, dedupe: str) -> None:
    try:
        await db.notifications.insert_one({'id': str(uuid.uuid4()), 'org_id': org_id, 'channel': 'in_app', 'user_id': user_id, 'category': 'support',
                                           'title': title[:120], 'detail': detail[:240], 'link': link, 'read': False, 'created_at': utcnow(),
                                           'dedupe_key': f'in_app:{dedupe}:{user_id}'})
    except DuplicateKeyError:
        pass


async def tell_requester(ticket: dict, reply: dict) -> None:
    """Bell + email to the person who opened the ticket. Never fails the reply itself."""
    try:
        link = f'/app/support?ticket={ticket["id"]}'
        await notify_user(ticket['org_id'], ticket['user_id'], f'Support replied · {ticket["number"]}', ticket['subject'], link, f'ticket:{reply["id"]}')
        user = await db.users.find_one({'id': ticket['user_id']}, {'_id': 0, 'email': 1, 'name': 1})
        if user:
            subject, html = email_templates.support_reply(name=(user.get('name') or 'there').split(' ')[0], number=ticket['number'], subject=ticket['subject'],
                                                          reply=reply['text'], url=f'{public_origin()}{link}', platform=EMAIL_FROM_NAME)
            await notify.enqueue_email(ticket['org_id'], kind='support_reply', category='support', to=user['email'], user_id=ticket['user_id'],
                                       subject=subject, html=html, dedupe_key=f'support:{reply["id"]}')
    except Exception:  # noqa: BLE001
        logger.exception('Support reply notification failed')


async def tell_support_inbox(ticket: dict, text: str, *, first: bool) -> None:
    inbox = (os.environ.get('SUPPORT_INBOX_EMAIL') or '').strip()
    if not inbox:
        return
    try:
        org = await db.organizations.find_one({'id': ticket['org_id']}, {'_id': 0, 'name': 1}) or {}
        subject, html = email_templates.support_new_message(number=ticket['number'], subject=ticket['subject'], business=org.get('name', ''),
                                                            category=CATEGORY_LABELS.get(ticket['category'], ticket['category']), text=text, first=first,
                                                            url=f'{public_origin()}/admin/support/{ticket["id"]}', platform=EMAIL_FROM_NAME)
        await notify.enqueue_email(ticket['org_id'], kind='support_inbox', category='support', to=inbox, subject=subject, html=html,
                                   dedupe_key=f'support-inbox:{ticket["id"]}:{len(ticket.get("messages", []))}')
    except Exception:  # noqa: BLE001
        logger.exception('Support inbox notification failed')
