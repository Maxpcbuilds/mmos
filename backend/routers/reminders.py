"""Payment reminders: a deterministic overdue / due-soon queue, AI-drafted copy and a reminder log.

Nothing is sent automatically (blueprint §5.3: every action needs a user click). The user copies
the draft into WhatsApp or email, then logs the reminder here. Delivery automation is Phase 8.
"""

import uuid
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException

from lib import ai_gateway, entitlements, payments
from lib.plans import feature_block
from lib.ai_provider import AIError, AINotConfigured, AIRejected, AIUnavailable
from lib.audit import audit
from lib.db import db, transaction
from lib.receivables import DUE_SOON_DAYS, balance_paise, days_overdue, reminder_candidates, resolved_status, today_ist
from lib.reminder_drafts import draft_is_faithful, draft_prompt, reminder_facts, template_reminder
from lib.tenancy import manage_finance
from models.finance import InvoiceOut, ReminderDraftIn, ReminderDraftOut, ReminderItem, ReminderLogIn, ReminderQueue

router = APIRouter(prefix='/finance', tags=['reminders'])
TEMPLATE_NOTICES = {
    AINotConfigured: "AI drafting isn't set up on this server yet, so here's the standard reminder template.",
    ai_gateway.AILimitReached: "You've used this month's AI requests, so here's the standard reminder template.",
    ai_gateway.AIRateLimited: "AI drafting is handling a lot of requests right now, so here's the standard reminder template.",
    ai_gateway.AIPaused: "AI drafting is paused for maintenance, so here's the standard reminder template.",
    AIRejected: "AI drafting is unavailable right now, so here's the standard reminder template.",
    AIUnavailable: "AI drafting is busy right now, so here's the standard reminder template.",
}
UNFAITHFUL_NOTICE = "The AI draft didn't pass our accuracy check, so here's the standard reminder template."


def _item(row: dict, customer: dict) -> dict:
    reminders = row.get('reminders') or []
    last = reminders[-1] if reminders else None
    return {
        'invoice_id': row['id'], 'number': row['number'], 'customer_id': row['customer_id'], 'customer_name': row['customer_name'],
        'contact_person': customer.get('contact_person', ''), 'phone': customer.get('phone', ''), 'email': customer.get('email', ''),
        'issue_date': row['issue_date'], 'due_date': row['due_date'], 'status': row['status'], 'bucket': row['bucket'],
        'days_overdue': row['days_overdue'], 'total_paise': row['total_paise'], 'balance_paise': balance_paise(row),
        'reminder_count': len(reminders), 'last_reminder_on': last['sent_on'] if last else None,
        'last_reminder_channel': last['channel'] if last else None,
    }


async def _contacts(org_id: str, customer_ids: list[str]) -> dict[str, dict]:
    if not customer_ids:
        return {}
    rows = await db.customers.find({'org_id': org_id, 'id': {'$in': customer_ids}}, {'_id': 0, 'id': 1, 'contact_person': 1, 'phone': 1, 'email': 1}).to_list(len(customer_ids))
    return {row['id']: row for row in rows}


async def _unpaid_invoice_item(invoice_id: str, org_id: str, today: date) -> dict:
    invoice = await db.invoices.find_one({'id': invoice_id, 'org_id': org_id}, {'_id': 0, 'lines': 0})
    if not invoice:
        raise HTTPException(404, 'Invoice not found')
    status = resolved_status(invoice, today)
    if status == 'draft':
        raise HTTPException(400, 'Mark the invoice as sent before sending reminders')
    if status == 'paid':
        raise HTTPException(400, 'This invoice is fully paid')
    overdue_by = days_overdue(invoice, today)
    row = {**invoice, 'status': status, 'days_overdue': overdue_by, 'bucket': 'overdue' if status == 'overdue' else 'due_soon'}
    return _item(row, (await _contacts(org_id, [invoice['customer_id']])).get(invoice['customer_id'], {}))


@router.get('/reminders', response_model=ReminderQueue)
async def reminder_queue(user: dict = Depends(manage_finance)):
    today = today_ist()
    invoices = await db.invoices.find({'org_id': user['org_id'], 'status': {'$ne': 'draft'}}, {'_id': 0, 'lines': 0}).to_list(None)
    rows = reminder_candidates(invoices, today)
    contacts = await _contacts(user['org_id'], sorted({row['customer_id'] for row in rows}))
    items = [_item(row, contacts.get(row['customer_id'], {})) for row in rows]
    overdue = [item for item in items if item['bucket'] == 'overdue']
    due_soon = [item for item in items if item['bucket'] == 'due_soon']
    return ReminderQueue(
        as_of=today.isoformat(), due_soon_window_days=DUE_SOON_DAYS,
        overdue_count=len(overdue), overdue_paise=sum(item['balance_paise'] for item in overdue),
        due_soon_count=len(due_soon), due_soon_paise=sum(item['balance_paise'] for item in due_soon),
        items=[ReminderItem(**item) for item in items],
    )


@router.post('/invoices/{invoice_id}/reminder-draft', response_model=ReminderDraftOut)
async def draft_reminder(invoice_id: str, body: ReminderDraftIn, user: dict = Depends(manage_finance)):
    item = await _unpaid_invoice_item(invoice_id, user['org_id'], today_ist())
    org = await db.organizations.find_one({'id': user['org_id']}, {'_id': 0, 'name': 1}) or {}
    facts = reminder_facts(item, user.get('name', ''), org.get('name', ''))
    pay_token = await payments.ensure_pay_token(await db.invoices.find_one({'id': invoice_id, 'org_id': user['org_id']}, {'_id': 0, 'id': 1, 'org_id': 1, 'status': 1, 'pay_token': 1}))
    link = payments.pay_url(pay_token) if pay_token else None
    suffix = f'\n\nView the invoice and pay: {link}' if link else ''
    template = template_reminder(facts, body.tone) + suffix
    plan_block = feature_block(await entitlements.current_plan(user['org_id']), 'ai_reminders')
    if plan_block:
        return ReminderDraftOut(text=template, source='template', notice=f"{plan_block} Here's the standard reminder template.", pay_url=link)
    system, prompt = draft_prompt(facts, body.tone)
    try:
        result = await ai_gateway.run(
            user, feature='reminder_draft', agent='finance', tier='small', system=system,
            contents=[{'role': 'user', 'parts': [{'text': prompt}]}], max_output_tokens=400,
        )
    except AIError as exc:
        notice = next((text for kind, text in TEMPLATE_NOTICES.items() if isinstance(exc, kind)), TEMPLATE_NOTICES[AIUnavailable])
        return ReminderDraftOut(text=template, source='template', notice=notice, pay_url=link)
    if result.blocked or not draft_is_faithful(result.text, facts):
        return ReminderDraftOut(text=template, source='template', notice=UNFAITHFUL_NOTICE, model=result.model, pay_url=link)
    return ReminderDraftOut(text=result.text.rstrip() + suffix, source='ai', model=result.model, pay_url=link)


@router.post('/invoices/{invoice_id}/reminders', response_model=InvoiceOut, status_code=201)
async def log_reminder(invoice_id: str, body: ReminderLogIn, user: dict = Depends(manage_finance)):
    today = today_ist()
    timestamp = datetime.now(timezone.utc).isoformat()
    reminder = {'id': str(uuid.uuid4()), 'sent_on': today.isoformat(), 'channel': body.channel, 'note': body.note, 'by_user_id': user['id'], 'at': timestamp}

    async def record(session):
        invoice = await db.invoices.find_one({'id': invoice_id, 'org_id': user['org_id']}, {'_id': 0, 'number': 1, 'status': 1, 'total_paise': 1, 'paid_paise': 1, 'due_date': 1}, session=session)
        if not invoice:
            raise HTTPException(404, 'Invoice not found')
        status = resolved_status(invoice, today)
        if status in ('draft', 'paid'):
            raise HTTPException(400, 'Reminders can only be logged for sent invoices with a balance due')
        await db.invoices.update_one(
            {'id': invoice_id, 'org_id': user['org_id']},
            {'$push': {'reminders': reminder}, '$set': {'updated_at': timestamp}},
            session=session,
        )
        await audit(user['org_id'], user['id'], 'invoice.reminder_logged', f'{invoice["number"]} · {body.channel}', session=session)

    await transaction(record)
    invoice = await db.invoices.find_one({'id': invoice_id, 'org_id': user['org_id']}, {'_id': 0, 'org_id': 0})
    return {**invoice, 'status': resolved_status(invoice, today)}
