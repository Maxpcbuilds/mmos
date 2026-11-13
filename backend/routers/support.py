"""Help & support for businesses: open a ticket, read MAXIMUMOS support's replies, reply, close.

Any member can open a ticket. Owners and admins see every ticket of their business; other members see
their own. Works even while the business is suspended (lib/security.SUSPENDED_ALLOWED), so a suspended
business can always reach support.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException

from lib import support
from lib.db import db
from lib.security import get_current_user, rate_limit
from models.admin import TicketIn, TicketOut, TicketReplyIn

router = APIRouter(prefix='/support', tags=['support'])


def _can_see(user: dict, ticket: dict) -> bool:
    return ticket['org_id'] == user['org_id'] and (user['role'] in ('owner', 'admin') or ticket['user_id'] == user['id'])


async def _ticket(ticket_id: str, user: dict) -> dict:
    ticket = await db.support_tickets.find_one({'id': ticket_id, 'org_id': user['org_id']}, {'_id': 0})
    if not ticket or not _can_see(user, ticket):
        raise HTTPException(404, 'Ticket not found')
    return ticket


@router.get('/tickets', response_model=list[TicketOut])
async def list_tickets(user: dict = Depends(get_current_user)):
    query = {'org_id': user['org_id']} if user['role'] in ('owner', 'admin') else {'org_id': user['org_id'], 'user_id': user['id']}
    rows = await db.support_tickets.find(query, {'_id': 0}).sort('updated_at', -1).limit(100).to_list(100)
    return [support.for_customer(row, with_messages=False) for row in rows]


@router.post('/tickets', response_model=TicketOut, status_code=201)
async def open_ticket(body: TicketIn, user: dict = Depends(get_current_user)):
    await rate_limit(f'support-open:{user["id"]}', 5, 3600)
    now = support.utcnow()
    ticket = {
        'id': str(uuid.uuid4()), 'number': await support.next_number(), 'org_id': user['org_id'], 'user_id': user['id'],
        'requester_name': user.get('name', ''), 'requester_email': user['email'], 'subject': ' '.join(body.subject.split()), 'category': body.category,
        'status': 'open', 'assigned_to': None, 'messages': [support.message('customer', user.get('name', ''), body.message)],
        'unread_by_support': True, 'unread_by_customer': False, 'created_at': now, 'updated_at': now,
    }
    await db.support_tickets.insert_one(dict(ticket))
    await support.tell_support_inbox(ticket, body.message, first=True)
    return support.for_customer(ticket)


@router.get('/tickets/{ticket_id}', response_model=TicketOut)
async def get_ticket(ticket_id: str, user: dict = Depends(get_current_user)):
    ticket = await _ticket(ticket_id, user)
    if ticket.get('unread_by_customer') and ticket['user_id'] == user['id']:
        await db.support_tickets.update_one({'id': ticket_id}, {'$set': {'unread_by_customer': False}})
        ticket['unread_by_customer'] = False
    return support.for_customer(ticket)


@router.post('/tickets/{ticket_id}/reply', response_model=TicketOut)
async def reply(ticket_id: str, body: TicketReplyIn, user: dict = Depends(get_current_user)):
    await _ticket(ticket_id, user)
    await rate_limit(f'support-reply:{user["id"]}', 30, 3600)
    msg = support.message('customer', user.get('name', ''), body.message)
    await db.support_tickets.update_one({'id': ticket_id}, {'$push': {'messages': msg}, '$set': {'status': 'open', 'unread_by_support': True, 'updated_at': msg['at']}})
    fresh = await _ticket(ticket_id, user)
    await support.tell_support_inbox(fresh, body.message, first=False)
    return support.for_customer(fresh)


@router.post('/tickets/{ticket_id}/close', response_model=TicketOut)
async def close(ticket_id: str, user: dict = Depends(get_current_user)):
    await _ticket(ticket_id, user)
    await db.support_tickets.update_one({'id': ticket_id}, {'$set': {'status': 'closed', 'updated_at': support.utcnow()}})
    return support.for_customer(await _ticket(ticket_id, user))
