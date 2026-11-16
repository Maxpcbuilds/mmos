"""Scheduled automations: a daily run (09:00 IST) and a weekly run (Mondays 09:00 IST) per business.

lib/scheduler.py calls run_due(now) every minute. Each (business, job, period) is claimed once through
a unique index on automation_runs, and every message carries its own dedupe key, so restarts,
overlapping workers or a crash mid-run never send anything twice. A run missed because the server was
down at 09:00 catches up later the same day; past days are never replayed.

Everything here is deterministic: amounts and dates come from lib.receivables and the wording from
versioned templates. AI is not involved in anything that is sent automatically.
"""

import logging
import uuid
from datetime import date, datetime, timedelta, timezone

from pymongo.errors import DuplicateKeyError

from lib import email_templates, notify, payments, whatsapp
from lib.billing import resolve
from lib.db import db
from lib.email import EMAIL_FROM_NAME
from lib.http_security import public_origin
from lib.plans import has_feature, minimum_plan, plan as plan_info
from lib.automation_rules import IST, STAGES, due_periods, last_week, slot, stage_for, summarise_week, week_key
from lib.payment_rules import due_custom_dates
from lib.receivables import WALK_IN_ID, balance_paise, days_overdue, format_date, format_inr, resolved_status
from lib.reminder_drafts import reminder_facts, template_reminder

logger = logging.getLogger(__name__)

STALE_RUN = timedelta(minutes=15)
DAILY_REMINDER_CAP = 50
QUIET_DAYS = 3
RECENT_OVERDUE_DAYS = 3

AUTOMATIONS = [
    {'key': 'payment_reminders', 'name': 'Payment reminders', 'job': 'daily', 'feature': 'email_reminders', 'available': True,
     'description': 'Reminds your customer 3 days before an invoice is due, then 1, 7, 15 and 30 days after it becomes overdue, or on the dates you pick for an invoice. By email, and on WhatsApp from your own number once you connect it. Every reminder links to a page where they can pay. Stops the moment the invoice is paid.',
     'schedule': 'Daily at 9:00 AM IST', 'channel': 'Email to your customers'},
    {'key': 'payment_receipts', 'name': 'Thank-you emails', 'job': None, 'feature': 'email_reminders', 'available': True,
     'description': "When a payment is recorded (by you, confirmed from a customer's message, or paid online), the customer gets a thank-you email with the amount and any balance still due.",
     'schedule': 'When a payment is recorded', 'channel': 'Email to your customers'},
    {'key': 'weekly_summary', 'name': 'Weekly business summary', 'job': 'weekly', 'feature': 'automations', 'available': True,
     'description': "Every Monday, owners, admins and accountants get last week's billing, collections, expenses and the oldest overdue invoices by email.",
     'schedule': 'Mondays at 9:00 AM IST', 'channel': 'Email to your team'},
]
AUTOMATION_KEYS = tuple(a['key'] for a in AUTOMATIONS if a['available'])


def automation(key: str) -> dict:
    return next(a for a in AUTOMATIONS if a['key'] == key)


# ---------- schedule ----------

async def next_run_at(job: str, org_id: str, now: datetime) -> datetime:
    local = now.astimezone(IST)
    today = local.date()
    if job == 'daily':
        run_slot, period, step = slot(today), today.isoformat(), timedelta(days=1)
    else:
        monday = today - timedelta(days=today.weekday())
        run_slot, period, step = slot(monday), week_key(monday), timedelta(days=7)
        if today != monday:
            return run_slot + step
    if local < run_slot:
        return run_slot
    ran = await db.automation_runs.find_one({'org_id': org_id, 'job': job, 'period': period}, {'_id': 1})
    # Once today's run has finished for every business, a business created later waits for the next slot.
    finished = await db.scheduler_runs.find_one({'_id': f'{job}:{period}'}, {'_id': 1})
    return run_slot + step if ran or finished else now


# ---------- settings & entitlement ----------

async def current_plan(org_id: str, now: datetime) -> str:
    return resolve(await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0}), now)['plan']


def entitled(plan_key: str, key: str) -> bool:
    return has_feature(plan_key, automation(key)['feature'])


def required_plan_name(key: str) -> str:
    return plan_info(minimum_plan(automation(key)['feature']))['name']


async def jobs_for(org_id: str) -> dict[str, dict]:
    rows = await db.automation_jobs.find({'org_id': org_id}, {'_id': 0}).to_list(50)
    return {row['key']: row for row in rows}


# ---------- payment reminders ----------

def reminder_channels(job: dict | None) -> tuple[bool, bool]:
    """(email, whatsapp) for the payment reminders automation. Email is on unless the owner turned it off."""
    settings = (job or {}).get('settings') or {}
    return settings.get('email', True) is not False, bool(settings.get('whatsapp'))


async def whatsapp_state(org_id: str, now: datetime | None = None) -> dict:
    """Can this business's reminders go out on WhatsApp right now, and how many more this month?"""
    now = now or datetime.now(timezone.utc)
    plan_key = await current_plan(org_id, now)
    state = {'ready': False, 'reason': None, 'left': 0, 'allowance': whatsapp.allowance(plan_key)}
    acct = await whatsapp.account(org_id)
    template = ((acct or {}).get('template') or {}).get('status')
    if not whatsapp.available():
        state['reason'] = "WhatsApp isn't set up on MAXIMUMOS yet"
    elif not has_feature(plan_key, 'whatsapp_reminders'):
        state['reason'] = f'WhatsApp reminders need the {plan_info(minimum_plan("whatsapp_reminders"))["name"]} plan or higher'
    elif not acct:
        state['reason'] = 'Connect your WhatsApp number in Automations'
    elif acct.get('status') != 'connected':
        state['reason'] = 'Connect WhatsApp again in Automations'
    elif template != 'approved':
        state['reason'] = ("Meta is still reviewing your WhatsApp reminder message" if template == 'pending'
                           else "Meta didn't approve your WhatsApp reminder message")
    else:
        state['ready'] = True
        state['left'] = max(0, state['allowance'] - await whatsapp.used_this_month(org_id, now))
    return state


async def plan_payment_reminders(org_id: str, run_date: date, *, now: datetime | None = None) -> list[dict]:
    """What the daily run on `run_date` would send: one row per invoice in a reminder stage it hasn't had yet,
    with the email and the WhatsApp message decided separately."""
    email_on, whatsapp_on = reminder_channels((await jobs_for(org_id)).get('payment_reminders'))
    wa = await whatsapp_state(org_id, now) if whatsapp_on else None
    invoices = await db.invoices.find({'org_id': org_id, 'status': {'$ne': 'draft'}, 'customer_id': {'$ne': WALK_IN_ID}}, {'_id': 0, 'lines': 0}).to_list(None)
    candidates = []  # walk-in sales have no contact details, so they never get reminders
    for invoice in invoices:
        if resolved_status(invoice, run_date) in ('draft', 'paid'):
            continue
        days = days_overdue(invoice, run_date)
        if invoice.get('reminder_dates'):
            # The owner picked dates for this invoice: those replace the standard schedule.
            look = stage_for(days) or STAGES[0]
            for day in due_custom_dates(invoice['reminder_dates'], run_date):
                candidates.append((invoice, days, (None, look[1], f'On your date ({format_date(day)})', look[3]), f'reminder:{invoice["id"]}:on:{day}'))
            continue
        stage = stage_for(days)
        if stage:
            candidates.append((invoice, days, stage, f'reminder:{invoice["id"]}:{stage[1]}'))
    if not candidates:
        return []
    keys = [c[3] for c in candidates]
    done = await db.notifications.find({'org_id': org_id, 'dedupe_key': {'$in': keys + [f'wa:{k}' for k in keys]}}, {'_id': 0, 'dedupe_key': 1}).to_list(None)
    done_keys = {row['dedupe_key'] for row in done}
    customer_ids = sorted({c[0]['customer_id'] for c in candidates})
    contacts = {row['id']: row for row in await db.customers.find(
        {'org_id': org_id, 'id': {'$in': customer_ids}},
        {'_id': 0, 'id': 1, 'email': 1, 'contact_person': 1, 'phone': 1, 'whatsapp_ok': 1, 'whatsapp_opted_out_at': 1}).to_list(None)}
    unsubscribed = await notify.unsubscribed_emails(org_id, 'payment_reminders')

    rows = []
    for invoice, days, stage, key in candidates:
        email_done, wa_done = key in done_keys, f'wa:{key}' in done_keys
        if (not email_on or email_done) and (wa is None or wa_done):
            continue
        customer = contacts.get(invoice['customer_id'], {})
        email = (customer.get('email') or '').lower()
        to = whatsapp.phone_to(customer.get('phone', ''))
        last = max((r['sent_on'] for r in invoice.get('reminders') or []), default=None)
        quiet = None
        if stage[0] is not None and last and (run_date - date.fromisoformat(last)).days < QUIET_DAYS:
            quiet = f'Reminded on {format_date(last)}; waits {QUIET_DAYS} days between reminders'
        email_send, email_reason = False, None
        if email_on and not email_done:
            if not email:
                email_reason = 'No email address on file for this customer'
            elif email in unsubscribed:
                email_reason = 'Customer unsubscribed from reminder emails'
            else:
                email_reason = quiet
            email_send = email_reason is None
        wa_send, wa_reason = False, None
        if wa is not None and not wa_done:
            if not wa['ready']:
                wa_reason = wa['reason']
            elif not customer.get('whatsapp_ok'):
                wa_reason = (f'Replied STOP on {format_date(customer["whatsapp_opted_out_at"])}' if customer.get('whatsapp_opted_out_at')
                             else "Customer hasn't agreed to WhatsApp messages")
            elif not to:
                wa_reason = 'No mobile number on file for this customer'
            else:
                wa_reason = quiet
            wa_send = wa_reason is None
        rows.append({
            'invoice_id': invoice['id'], 'number': invoice['number'], 'customer_id': invoice['customer_id'], 'customer_name': invoice['customer_name'],
            'contact_person': customer.get('contact_person', ''), 'email': email, 'due_date': invoice['due_date'], 'days_overdue': days,
            'total_paise': invoice['total_paise'], 'balance_paise': balance_paise(invoice), 'stage': stage[1], 'stage_label': stage[2],
            'tone': stage[3], 'dedupe_key': key, 'owner_date': stage[0] is None, 'pay_token': invoice.get('pay_token'), 'status': invoice['status'],
            'email_send': email_send, 'email_reason': email_reason, 'whatsapp_used': wa is not None,
            'whatsapp_to': to, 'whatsapp_label': whatsapp.masked(to) if to else '', 'whatsapp_send': wa_send, 'whatsapp_reason': wa_reason,
        })
    rows.sort(key=lambda r: (-r['days_overdue'], -r['balance_paise'], r['number']))
    emails = messages = 0
    for row in rows:
        if row['email_send']:
            emails += 1
            if emails > DAILY_REMINDER_CAP:
                row['email_send'], row['email_reason'] = False, f'Over the daily limit of {DAILY_REMINDER_CAP} reminder emails; goes out on a later day'
        if row['whatsapp_send']:
            messages += 1
            if messages > wa['left']:
                row['whatsapp_send'], row['whatsapp_reason'] = False, f"This month's {wa['allowance']} WhatsApp reminders are used up"
            elif messages > DAILY_REMINDER_CAP:
                row['whatsapp_send'], row['whatsapp_reason'] = False, f'Over the daily limit of {DAILY_REMINDER_CAP} WhatsApp reminders; goes out on a later day'
        row['will_send'] = row['email_send'] or row['whatsapp_send']
        row['reason'] = None if row['will_send'] else (row['email_reason'] or row['whatsapp_reason'] or 'Already sent')
    return rows


async def render_payment_reminder(org: dict, row: dict, contact_email: str, *, token: str | None, pay_token: str | None) -> tuple[str, str]:
    facts = reminder_facts(row, '', org['name'])
    letter = template_reminder(facts, row['tone'])
    unsubscribe = f'{public_origin()}/unsubscribe?token={token or "preview"}'
    return email_templates.payment_reminder(facts, row['stage'], letter, contact_email=contact_email, platform=EMAIL_FROM_NAME, unsubscribe_url=unsubscribe,
                                            pay_url=payments.pay_url(pay_token or 'preview'))


async def contact_email_for(org_id: str) -> str:
    job = (await jobs_for(org_id)).get('payment_reminders') or {}
    return (job.get('settings') or {}).get('contact_email') or await default_contact_email(org_id)


async def render_thank_you(org: dict, invoice: dict, payment: dict, customer: dict, remaining: int, *, pay_token: str | None, token: str | None) -> tuple[str, str]:
    return email_templates.payment_thanks(
        business=org['name'], greeting_name=(customer.get('contact_person') or '').split(' ')[0] or 'there', amount=format_inr(payment['amount_paise']),
        number=invoice['number'], paid_on=format_date(payment['received_on']), remaining=format_inr(remaining) if remaining > 0 else None,
        pay_url=payments.pay_url(pay_token) if pay_token else None, contact_email=await contact_email_for(org['id']), platform=EMAIL_FROM_NAME,
        unsubscribe_url=f'{public_origin()}/unsubscribe?token={token or "preview"}')


async def default_contact_email(org_id: str) -> str:
    owners = [m for m in await notify.members(org_id) if m['role'] == 'owner']
    return owners[0]['email'] if owners else ''


async def _send_payment_reminders(org: dict, job: dict, run_date: date, now: datetime) -> dict:
    contact = (job.get('settings') or {}).get('contact_email') or await default_contact_email(org['id'])
    queued, messages, skipped = 0, 0, []
    for row in await plan_payment_reminders(org['id'], run_date, now=now):
        if not row['will_send']:
            skipped.append({'number': row['number'], 'customer_name': row['customer_name'], 'reason': row['reason']})
            continue
        pay_token = await payments.ensure_pay_token({'id': row['invoice_id'], 'org_id': org['id'], 'status': row['status'], 'pay_token': row['pay_token']})
        meta = {'invoice_id': row['invoice_id'], 'customer_id': row['customer_id'], 'stage': row['stage'], 'stage_label': row['stage_label'], 'number': row['number']}
        if row['email_send']:
            token = await notify.subscription_token(org['id'], 'payment_reminders', row['email'])
            subject, html = await render_payment_reminder(org, row, contact, token=token, pay_token=pay_token)
            created = await notify.enqueue_email(
                org['id'], kind='payment_reminder', category='payment_reminders', automation='payment_reminders', to=row['email'],
                subject=subject, html=html, dedupe_key=row['dedupe_key'], from_name=f'{org["name"]} via {EMAIL_FROM_NAME}', meta=meta, now=now,
            )
            queued += 1 if created else 0
        if row['whatsapp_send'] and pay_token:
            created = await notify.enqueue_whatsapp(
                org['id'], kind='payment_reminder', category='payment_reminders', automation='payment_reminders', to=row['whatsapp_to'],
                summary=f'Payment reminder · {row["number"]} · {format_inr(row["balance_paise"])} · {row["stage_label"]}',
                params=whatsapp.reminder_params(reminder_facts(row, '', org['name'])), button=pay_token,
                dedupe_key=f'wa:{row["dedupe_key"]}', meta=meta, now=now,
            )
            messages += 1 if created else 0
    return {'queued': queued, 'whatsapp_queued': messages, 'skipped_count': len(skipped), 'skipped': skipped[:20]}


# ---------- weekly summary ----------

async def weekly_figures(org_id: str, run_date: date) -> tuple[str, dict]:
    start, end = last_week(run_date)
    invoices = await db.invoices.find({'org_id': org_id}, {'_id': 0, 'lines': 0}).to_list(None)
    expenses = await db.expenses.find({'org_id': org_id, 'date': {'$gte': start.isoformat(), '$lte': end.isoformat()}}, {'_id': 0}).to_list(None)
    customers = await db.customers.find({'org_id': org_id}, {'_id': 0, 'next_follow_up': 1, 'segment': 1, 'created_at': 1}).to_list(None)
    return f'{format_date(start.isoformat())} – {format_date(end.isoformat())}', summarise_week(invoices, expenses, customers, start, end, run_date)


async def render_weekly_summary(org: dict, recipient_name: str, run_date: date, *, token: str | None) -> tuple[str, str]:
    label, figures = await weekly_figures(org['id'], run_date)
    return email_templates.weekly_summary(
        business=org['name'], recipient_name=(recipient_name or 'there').split(' ')[0], period_label=label, rows=figures['rows'],
        overdue=figures['overdue'], follow_ups_due=figures['follow_ups_due'], app_url=f'{public_origin()}/app/overview',
        platform=EMAIL_FROM_NAME, unsubscribe_url=f'{public_origin()}/unsubscribe?token={token or "preview"}',
    )


async def _send_weekly_summary(org: dict, period: str, run_date: date, now: datetime) -> dict:
    queued = 0
    for member in await notify.recipients(org['id'], 'weekly_summary'):
        token = await notify.subscription_token(org['id'], 'weekly_summary', member['email'], user_id=member['user_id'])
        subject, html = await render_weekly_summary(org, member['name'], run_date, token=token)
        created = await notify.enqueue_email(org['id'], kind='weekly_summary', category='weekly_summary', automation='weekly_summary', to=member['email'],
                                             user_id=member['user_id'], subject=subject, html=html, dedupe_key=f'weekly:{period}:{member["user_id"]}', now=now)
        queued += 1 if created else 0
    return {'queued': queued}


# ---------- always-on daily work ----------

async def _billing_reminders(org: dict, now: datetime) -> int:
    state = resolve(await db.subscriptions.find_one({'org_id': org['id']}, {'_id': 0}), now)
    billing_url = f'{public_origin()}/app/settings?tab=billing'
    plan_name = plan_info(state['plan'])['name'] if state['plan'] != 'free' else ''
    owners = await notify.recipients(org['id'], 'billing')
    sent = 0
    if state['phase'] == 'trial' and state['autopay_status'] != 'authorized' and state['trial_days_left'] in (1, 3):
        days, ends_on = state['trial_days_left'], format_date(state['trial_ends_at'])
        key = f'trial_ending:{state["trial_ends_at"]}:{days}'
        for owner in owners:
            subject, html = email_templates.trial_ending(name=(owner['name'] or 'there').split(' ')[0], business=org['name'], plan_name=plan_name,
                                                         ends_on=ends_on, days_left=days, billing_url=billing_url, platform=EMAIL_FROM_NAME)
            sent += 1 if await notify.enqueue_email(org['id'], kind='trial_ending', category='billing', to=owner['email'], user_id=owner['user_id'],
                                                    subject=subject, html=html, dedupe_key=f'{key}:{owner["user_id"]}', now=now) else 0
        await notify.notify_members(org['id'], 'billing', f'{plan_name} trial ends {"tomorrow" if days == 1 else f"in {days} days"}',
                                    f'Set up autopay by {ends_on} to keep {plan_name}, or move to Free automatically. Nothing is charged or deleted.', '/app/settings?tab=billing', dedupe=key, now=now)
    if state['phase'] == 'past_due' and state['grace_until']:
        grace = datetime.fromisoformat(state['grace_until'])
        left = max(0, ((grace if grace.tzinfo else grace.replace(tzinfo=timezone.utc)) - now).days)
        stage = 'first' if left >= 5 else 'last' if left <= 1 else 'middle'
        key = f'payment_failed:{state["grace_until"]}:{stage}'
        until = format_date(state['grace_until'])
        for owner in owners:
            subject, html = email_templates.payment_failed(name=(owner['name'] or 'there').split(' ')[0], business=org['name'], plan_name=plan_name,
                                                           access_until=until, billing_url=billing_url, platform=EMAIL_FROM_NAME)
            sent += 1 if await notify.enqueue_email(org['id'], kind='payment_failed', category='billing', to=owner['email'], user_id=owner['user_id'],
                                                    subject=subject, html=html, dedupe_key=f'{key}:{owner["user_id"]}', now=now) else 0
        await notify.notify_members(org['id'], 'billing', f'{plan_name} payment failed', f'{plan_name} stays on until {until} while the payment is retried.',
                                    '/app/settings?tab=billing', dedupe=key, now=now)
    return sent


async def _overdue_alerts(org: dict, run_date: date, now: datetime) -> int:
    invoices = await db.invoices.find({'org_id': org['id'], 'status': {'$nin': ['draft', 'paid']}}, {'_id': 0, 'lines': 0, 'reminders': 0, 'payments': 0}).to_list(None)
    created = 0
    for invoice in invoices:
        days = days_overdue(invoice, run_date)
        if resolved_status(invoice, run_date) == 'overdue' and 1 <= days <= RECENT_OVERDUE_DAYS:
            created += await notify.notify_members(org['id'], 'overdue', 'Invoice overdue',
                                                   f'{invoice["number"]} · {invoice["customer_name"]} · {format_inr(balance_paise(invoice))} was due {format_date(invoice["due_date"])}',
                                                   '/app/finance?tab=reminders', dedupe=f'overdue:{invoice["id"]}', now=now)
    return created


async def _follow_up_digest(org: dict, run_date: date, now: datetime) -> int:
    today = run_date.isoformat()
    rows = await db.customers.find({'org_id': org['id'], 'next_follow_up': {'$ne': None, '$lte': today}, 'segment': {'$ne': 'inactive'}}, {'_id': 0, 'next_follow_up': 1}).to_list(None)
    rows = [r for r in rows if r.get('next_follow_up')]
    if not rows:
        return 0
    due_today = sum(1 for r in rows if r['next_follow_up'] == today)
    late = len(rows) - due_today
    detail = ' · '.join(part for part in (f'{due_today} due today' if due_today else '', f'{late} overdue' if late else '') if part)
    return await notify.notify_members(org['id'], 'follow_ups', f'{len(rows)} customer follow-up{"" if len(rows) == 1 else "s"} to do', detail,
                                       '/app/customers', dedupe=f'follow_ups:{today}', now=now)


# ---------- runs ----------

async def run_daily(org: dict, run_date: date, now: datetime) -> dict:
    result = {'billing_emails': await _billing_reminders(org, now), 'overdue_alerts': await _overdue_alerts(org, run_date, now),
              'follow_up_alerts': await _follow_up_digest(org, run_date, now)}
    job = (await jobs_for(org['id'])).get('payment_reminders')
    if job and job.get('enabled'):
        if entitled(await current_plan(org['id'], now), 'payment_reminders'):
            result['payment_reminders'] = await _send_payment_reminders(org, job, run_date, now)
        else:
            result['payment_reminders'] = {'paused': f'Needs the {required_plan_name("payment_reminders")} plan or higher'}
    return result


async def run_weekly(org: dict, period: str, run_date: date, now: datetime) -> dict:
    job = (await jobs_for(org['id'])).get('weekly_summary')
    if not (job and job.get('enabled')):
        return {}
    if not entitled(await current_plan(org['id'], now), 'weekly_summary'):
        return {'weekly_summary': {'paused': f'Needs the {required_plan_name("weekly_summary")} plan or higher'}}
    return {'weekly_summary': await _send_weekly_summary(org, period, run_date, now)}


async def _claim(org_id: str, job: str, period: str, now: datetime) -> str:
    """'claimed' when this worker should run it, 'done' when it already ran, 'busy' when another worker is on it."""
    try:
        await db.automation_runs.insert_one({'id': str(uuid.uuid4()), 'org_id': org_id, 'job': job, 'period': period, 'status': 'running',
                                             'started_at': now, 'finished_at': None, 'result': {}})
        return 'claimed'
    except DuplicateKeyError:
        pass
    reclaimed = await db.automation_runs.update_one({'org_id': org_id, 'job': job, 'period': period, 'status': 'running', 'started_at': {'$lt': now - STALE_RUN}},
                                                    {'$set': {'started_at': now}})
    if reclaimed.modified_count:
        return 'claimed'
    row = await db.automation_runs.find_one({'org_id': org_id, 'job': job, 'period': period}, {'_id': 0, 'status': 1})
    return 'busy' if row and row['status'] == 'running' else 'done'


async def run_due(now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    run_date = now.astimezone(IST).date()
    summary = {}
    for job, period in due_periods(now):
        marker = f'{job}:{period}'
        if await db.scheduler_runs.find_one({'_id': marker}, {'_id': 1}):
            continue
        complete, ran = True, 0
        for org in await db.organizations.find({'suspension': None}, {'_id': 0, 'id': 1, 'name': 1}).to_list(100000):
            claim = await _claim(org['id'], job, period, now)
            if claim == 'busy':
                complete = False
            if claim != 'claimed':
                continue
            try:
                result = await (run_daily(org, run_date, now) if job == 'daily' else run_weekly(org, period, run_date, now))
                status = 'done'
            except Exception as exc:  # noqa: BLE001 - one business failing must not stop the others
                logger.exception('Automation run %s failed for org %s', marker, org['id'])
                result, status = {'error': type(exc).__name__}, 'failed'
            await db.automation_runs.update_one({'org_id': org['id'], 'job': job, 'period': period},
                                                {'$set': {'status': status, 'finished_at': datetime.now(timezone.utc), 'result': result}})
            ran += 1
        if complete:
            try:
                await db.scheduler_runs.insert_one({'_id': marker, 'finished_at': datetime.now(timezone.utc), 'organizations': ran})
            except DuplicateKeyError:
                pass
        summary[marker] = ran
    return summary
