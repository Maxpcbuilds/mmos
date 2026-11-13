"""Support inbox in the admin console (mounted at /api/admin/tickets). Support and super admins.

Reading a ticket needs no extra reason (the business asked us); replies, notes and status changes are
audit-logged. Internal notes stay inside the console.
"""

import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query

from lib import support
from lib.admin_auth import admin_audit, require_admin
from lib.billing import resolve
from lib.db import db
from lib.plans import plan as plan_info
from models.admin import AdminTicketOut, AdminTicketReplyIn, TicketStatusIn

router = APIRouter(prefix='/tickets', tags=['admin-support'])
support_team = require_admin('support')


async def _out(ticket: dict, *, with_messages: bool) -> dict:
    org = await db.organizations.find_one({'id': ticket['org_id']}, {'_id': 0, 'name': 1}) or {}
    sub = await db.subscriptions.find_one({'org_id': ticket['org_id']}, {'_id': 0})
    return {**{k: ticket.get(k) for k in support.PUBLIC_FIELDS}, 'org_id': ticket['org_id'], 'org_name': org.get('name', ''),
            'org_plan': plan_info(resolve(sub, datetime.now(timezone.utc))['plan'])['name'], 'requester_email': ticket.get('requester_email', ''),
            'assigned_to': ticket.get('assigned_to'), 'unread_by_support': bool(ticket.get('unread_by_support')),
            'messages': ticket.get('messages', []) if with_messages else []}


async def _ticket(ticket_id: str) -> dict:
    ticket = await db.support_tickets.find_one({'id': ticket_id}, {'_id': 0})
    if not ticket:
        raise HTTPException(404, 'Ticket not found')
    return ticket


@router.get('', response_model=list[AdminTicketOut])
async def list_tickets(status: str = Query('open', pattern='^(open|waiting|closed|all)$'), q: str = Query('', max_length=80), admin: dict = Depends(support_team)):
    query: dict = {} if status == 'all' else {'status': status}
    if q.strip():
        pattern = re.compile(re.escape(q.strip()), re.IGNORECASE)
        query['$or'] = [{'subject': pattern}, {'number': q.strip().upper()}, {'requester_email': q.strip().lower()}]
    rows = await db.support_tickets.find(query, {'_id': 0}).sort('updated_at', -1).limit(200).to_list(200)
    return [await _out(row, with_messages=False) for row in rows]


@router.get('/{ticket_id}', response_model=AdminTicketOut)
async def get_ticket(ticket_id: str, admin: dict = Depends(support_team)):
    ticket = await _ticket(ticket_id)
    if ticket.get('unread_by_support'):
        await db.support_tickets.update_one({'id': ticket_id}, {'$set': {'unread_by_support': False}})
        ticket['unread_by_support'] = False
    return await _out(ticket, with_messages=True)


@router.post('/{ticket_id}/reply', response_model=AdminTicketOut)
async def reply(ticket_id: str, body: AdminTicketReplyIn, admin: dict = Depends(support_team)):
    ticket = await _ticket(ticket_id)
    msg = support.message('support', 'MAXIMUMOS support' if not body.internal else admin['name'] or admin['email'], body.message, internal=body.internal)
    update = {'updated_at': msg['at'], 'assigned_to': ticket.get('assigned_to') or admin['email']}
    if not body.internal:
        update.update(status=body.status or 'waiting', unread_by_customer=True)
    elif body.status:
        update['status'] = body.status
    await db.support_tickets.update_one({'id': ticket_id}, {'$push': {'messages': msg}, '$set': update})
    await admin_audit(admin, 'ticket.note' if body.internal else 'ticket.replied', target_type='ticket', target_id=ticket_id, org_id=ticket['org_id'],
                      detail=ticket['number'])
    if not body.internal:
        await support.tell_requester(ticket, msg)
    return await _out(await _ticket(ticket_id), with_messages=True)


@router.post('/{ticket_id}/status', response_model=AdminTicketOut)
async def set_status(ticket_id: str, body: TicketStatusIn, admin: dict = Depends(support_team)):
    ticket = await _ticket(ticket_id)
    await db.support_tickets.update_one({'id': ticket_id}, {'$set': {'status': body.status, 'updated_at': support.utcnow()}})
    await admin_audit(admin, 'ticket.status', target_type='ticket', target_id=ticket_id, org_id=ticket['org_id'], detail=f'{ticket["number"]} → {body.status}')
    return await _out(await _ticket(ticket_id), with_messages=True)
