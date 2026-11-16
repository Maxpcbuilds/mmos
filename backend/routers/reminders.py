"""Payment reminders: a deterministic overdue / due-soon queue, AI-drafted copy, "Email it now" and a reminder log.

Every message needs a user click (blueprint §5.3). "Email it now" queues the reminder in the same outbox as the
automatic 9 AM reminders; it is added to the invoice's history only once the email has really been sent
(lib/notify._after_sent), so the history never claims a message that didn't go out. WhatsApp, calls and the
owner's own email app happen outside MAXIMUMOS: the owner saves those to the history themselves.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException

from lib import ai_gateway, email_templates, entitlements, notify, payments
from lib.automation_rules import stage_for
from lib.automations import DAILY_REMINDER_CAP, contact_email_for
from lib.email import EMAIL_FROM_NAME
from lib.http_security import public_origin
from lib.security import rate_limit
from lib.plans import feature_block
from lib.ai_provider import AIError, AINotConfigured, AIRejected, AIUnavailable
from lib.audit import audit
from lib.db import db, transaction
from lib.receivables import DUE_SOON_DAYS, WALK_IN_ID, balance_paise, days_overdue, reminder_candidates, resolved_status, today_ist
from lib.reminder_drafts import draft_is_faithful, draft_prompt, reminder_facts, template_reminder
from lib.tenancy import manage_finance
from models.finance import InvoiceOut, ReminderDraftIn, ReminderDraftOut, ReminderEmailIn, ReminderEmailOut, ReminderItem, ReminderLogIn, ReminderQueue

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
PAY_LINE = 'View the invoice and pay:'  # the draft's own link line; the email has a Pay button instead
EMAIL_STATE_DAYS = 14


def _item(row: dict, customer: dict, email: dict | None = None) -> dict:
    reminders = row.get('reminders') or []
    last = reminders[-1] if reminders else None
    return {
        'email_status': email['status'] if email else None, 'email_note': _email_note(email) if email else None,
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


def _email_note(row: dict) -> str:
    if row['status'] == 'queued':
        if row.get('last_error'):
            return f"Email to {row['to']} is being retried: {row['last_error']}"[:240]
        return f"Email to {row['to']} is queued and goes out within a minute."
    verb = 'failed' if row['status'] == 'failed' else 'was not sent'
    return f"Email to {row['to']} {verb}: {row.get('last_error') or 'unknown reason'}"[:240]


async def _email_states(org_id: str, invoice_ids: list[str]) -> dict[str, dict]:
    """The newest reminder email per invoice that has NOT been delivered (queued, failed or skipped) in the last two weeks."""
    if not invoice_ids:
        return {}
    since = (datetime.now(timezone.utc) - timedelta(days=EMAIL_STATE_DAYS)).isoformat()
    rows = await db.notifications.find(
        {'org_id': org_id, 'channel': 'email', 'kind': 'payment_reminder', 'meta.invoice_id': {'$in': invoice_ids}, 'created_at': {'$gte': since}},
        {'_id': 0, 'status': 1, 'last_error': 1, 'to': 1, 'created_at': 1, 'meta.invoice_id': 1},
    ).sort('created_at', -1).to_list(500)
    newest: dict[str, dict] = {}
    for row in rows:
        newest.setdefault(row['meta']['invoice_id'], row)
    return {key: row for key, row in newest.items() if row['status'] in ('queued', 'failed', 'skipped')}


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
    invoices = await db.invoices.find({'org_id': user['org_id'], 'status': {'$ne': 'draft'}, 'customer_id': {'$ne': WALK_IN_ID}}, {'_id': 0, 'lines': 0}).to_list(None)
    rows = reminder_candidates(invoices, today)  # walk-in sales have nobody to remind
    contacts = await _contacts(user['org_id'], sorted({row['customer_id'] for row in rows}))
    emails = await _email_states(user['org_id'], [row['id'] for row in rows])
    items = [_item(row, contacts.get(row['customer_id'], {}), emails.get(row['id'])) for row in rows]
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


def _letter(text: str) -> str:
    """The message as the owner edited it, minus the draft's pay-link line (the email carries a Pay button)."""
    lines = [line for line in text.replace('\r\n', '\n').split('\n') if not line.strip().startswith(PAY_LINE)]
    return '\n'.join(lines).strip()


@router.post('/invoices/{invoice_id}/reminders/email', response_model=ReminderEmailOut, status_code=202)
async def email_reminder(invoice_id: str, body: ReminderEmailIn, user: dict = Depends(manage_finance)):
    """Send this reminder to the customer by email now, from "<business> via MAXIMUMOS", with a Pay button."""
    org_id = user['org_id']
    item = await _unpaid_invoice_item(invoice_id, org_id, today_ist())
    block = feature_block(await entitlements.current_plan(org_id), 'email_reminders')
    if block:
        raise HTTPException(402, block)
    to = (item['email'] or '').strip().lower()
    if not to:
        raise HTTPException(400, f"{item['customer_name']} has no email address. Add one in Customers, or send this reminder on WhatsApp.")
    if await notify.is_unsubscribed(org_id, 'payment_reminders', to):
        raise HTTPException(409, f"{to} unsubscribed from payment reminder emails, so MAXIMUMOS won't email them. Remind them on WhatsApp or by phone instead.")
    org = await db.organizations.find_one({'id': org_id}, {'_id': 0, 'name': 1}) or {}
    facts = reminder_facts(item, user.get('name', ''), org.get('name', ''))
    letter = _letter(body.text)
    if len(letter) > 1200:
        raise HTTPException(422, 'Keep the message under 1,200 characters.')
    if not draft_is_faithful(letter, facts):
        raise HTTPException(422, f"Keep the invoice number {facts['number']} and the balance {facts['balance']} in the message, with no other amounts, so your customer can match it to the invoice.")
    await rate_limit(f'reminder-email:{org_id}', DAILY_REMINDER_CAP, 86400)
    pay_token = await payments.ensure_pay_token(await db.invoices.find_one({'id': invoice_id, 'org_id': org_id}, {'_id': 0, 'id': 1, 'org_id': 1, 'status': 1, 'pay_token': 1}))
    token = await notify.subscription_token(org_id, 'payment_reminders', to)
    stage = stage_for(item['days_overdue']) if item['days_overdue'] > 0 else None
    subject, html = email_templates.payment_reminder(
        facts, stage[1] if stage else 'before_due', letter, contact_email=await contact_email_for(org_id), platform=EMAIL_FROM_NAME,
        unsubscribe_url=f'{public_origin()}/unsubscribe?token={token}', pay_url=payments.pay_url(pay_token) if pay_token else None,
    )
    created = await notify.enqueue_email(
        org_id, kind='payment_reminder', category='payment_reminders', to=to, subject=subject, html=html,
        dedupe_key=f'manual-reminder:{invoice_id}:{today_ist().isoformat()}', from_name=f"{org.get('name', '')} via {EMAIL_FROM_NAME}",
        meta={'invoice_id': invoice_id, 'customer_id': item['customer_id'], 'number': item['number'], 'by_user_id': user['id'], 'by_name': user.get('name', '')},
    )
    if not created:
        raise HTTPException(409, f"A reminder email for {item['number']} already went out today. Try again tomorrow, or remind them on WhatsApp.")
    await audit(org_id, user['id'], 'invoice.reminder_emailed', f"{item['number']} · {to}")
    return ReminderEmailOut(to=to, status='queued', message=f"MAXIMUMOS emails {to} within a minute. It's added to the history once it has been sent.")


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
