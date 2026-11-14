"""Automations: switch scheduled emails and WhatsApp reminders on/off, see exactly who the next run will
remind and how, preview the email, and read the delivery log. Owners and admins manage; accountants can look. Staff have no access
(these screens show amounts owed)."""

from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException

from lib import automations as auto, whatsapp
from lib.audit import audit
from lib.billing import resolve
from lib.db import db
from lib.email import EMAIL_FROM_NAME
from lib.plans import has_feature, minimum_plan, plan as plan_info
from lib.tenancy import manage_business, require_roles
from models.automations import (AutomationActivity, AutomationKey, AutomationList, AutomationOut, AutomationUpdate, DeliveryOut,
                                EmailPreview, LastRun, RunOut, UpcomingReminder, UpcomingReminders)

router = APIRouter(prefix='/automations', tags=['automations'])
view_automations = require_roles('owner', 'admin', 'accountant')


def _iso(value) -> str | None:
    if value is None:
        return None
    return value.isoformat() if isinstance(value, datetime) else str(value)


def _run_summary(job: str, result: dict) -> str:
    if result.get('error'):
        return 'Something went wrong in this run. Nothing was sent twice; the next run tries again.'
    if job == 'weekly':
        weekly = result.get('weekly_summary') or {}
        return weekly.get('paused') or f'{weekly.get("queued", 0)} summary email(s) queued'
    parts = []
    reminders = result.get('payment_reminders')
    if reminders:
        if reminders.get('paused'):
            parts.append(reminders['paused'])
        else:
            sent = f'{reminders.get("queued", 0)} reminder email(s)'
            if reminders.get('whatsapp_queued'):
                sent += f' and {reminders["whatsapp_queued"]} WhatsApp reminder(s)'
            parts.append(f'{sent} queued, {reminders.get("skipped_count", 0)} held back')
    if result.get('overdue_alerts'):
        parts.append(f'{result["overdue_alerts"]} overdue alert(s)')
    if result.get('follow_up_alerts'):
        parts.append(f'{result["follow_up_alerts"]} follow-up alert(s)')
    if result.get('billing_emails'):
        parts.append(f'{result["billing_emails"]} billing email(s)')
    return ' · '.join(parts) or 'Nothing needed today'


async def _last_run(org_id: str, key: str) -> LastRun | None:
    job = auto.automation(key)['job']
    if job is None:  # event-driven (thank-you emails): no scheduled runs
        return None
    rows = await db.automation_runs.find({'org_id': org_id, 'job': job, f'result.{key}': {'$exists': True}}, {'_id': 0}).sort('started_at', -1).limit(1).to_list(1)
    if not rows:
        return None
    row = rows[0]
    return LastRun(at=_iso(row.get('finished_at') or row['started_at']), status=row['status'], summary=_run_summary(job, {key: row['result'][key]}))


async def _item(org_id: str, spec: dict, plan_key: str, jobs: dict, now: datetime) -> AutomationOut:
    required = auto.required_plan_name(spec['key']) if spec['available'] else plan_info('business')['name']
    if not spec['available']:
        return AutomationOut(**{k: spec[k] for k in ('key', 'name', 'description', 'schedule', 'channel', 'available', 'unavailable_reason')},
                             required_plan=required, entitled=False, enabled=False, state='unavailable')
    job = jobs.get(spec['key']) or {}
    enabled = bool(job.get('enabled'))
    is_entitled = auto.entitled(plan_key, spec['key'])
    since = (now - timedelta(days=30)).isoformat()
    base = {'org_id': org_id, 'channel': {'$in': ['email', 'whatsapp']}, 'automation': spec['key'], 'created_at': {'$gte': since}}
    contact, email_on, whatsapp_on, channel = None, True, False, spec['channel']
    if spec['key'] == 'payment_reminders':
        contact = (job.get('settings') or {}).get('contact_email') or await auto.default_contact_email(org_id)
        email_on, whatsapp_on = auto.reminder_channels(job)
        channel = {(True, True): 'Email and WhatsApp to your customers', (False, True): 'WhatsApp to your customers'}.get((email_on, whatsapp_on), channel)
    return AutomationOut(
        **{k: spec[k] for k in ('key', 'name', 'description', 'schedule', 'available')}, channel=channel,
        email_on=email_on, whatsapp_on=whatsapp_on,
        required_plan=required, entitled=is_entitled, enabled=enabled,
        state='paused' if enabled and not is_entitled else 'on' if enabled else 'off',
        contact_email=contact,
        next_run_at=_iso(await auto.next_run_at(spec['job'], org_id, now)) if enabled and is_entitled and spec['job'] else None,
        last_run=await _last_run(org_id, spec['key']),
        sent_30d=await db.notifications.count_documents({**base, 'status': 'sent'}),
        failed_30d=await db.notifications.count_documents({**base, 'status': 'failed'}),
    )


async def _list(user: dict) -> AutomationList:
    now = datetime.now(timezone.utc)
    subscription = await db.subscriptions.find_one({'org_id': user['org_id']}, {'_id': 0})
    state = resolve(subscription, now)
    jobs = await auto.jobs_for(user['org_id'])
    items = [await _item(user['org_id'], spec, state['plan'], jobs, now) for spec in auto.AUTOMATIONS]
    return AutomationList(plan=state['plan'], plan_name=plan_info(state['plan'])['name'], can_manage=user['role'] in ('owner', 'admin'),
                          can_start_trial=user['role'] == 'owner' and state['phase'] == 'free' and not (subscription or {}).get('trial'), items=items)


@router.get('', response_model=AutomationList)
async def list_automations(user: dict = Depends(view_automations)):
    return await _list(user)


@router.put('/{key}', response_model=AutomationOut)
async def update_automation(key: AutomationKey, body: AutomationUpdate, user: dict = Depends(manage_business)):
    now = datetime.now(timezone.utc)
    plan_key = await auto.current_plan(user['org_id'], now)
    if body.enabled and not auto.entitled(plan_key, key):
        raise HTTPException(403, f'This automation needs the {auto.required_plan_name(key)} plan or higher. Start the free trial or upgrade in Settings → Plan & billing.')
    current = (await auto.jobs_for(user['org_id'])).get(key) or {}
    settings = dict(current.get('settings') or {})
    if key == 'payment_reminders':
        contact = body.contact_email or settings.get('contact_email') or await auto.default_contact_email(user['org_id'])
        if body.enabled and not contact:
            raise HTTPException(400, 'Add the email address customers should reply to.')
        settings['contact_email'] = str(contact).lower() if contact else ''
        if body.whatsapp:
            if not auto.entitled(plan_key, 'payment_reminders') or not has_feature(plan_key, 'whatsapp_reminders'):
                raise HTTPException(403, f'WhatsApp reminders need the {plan_info(minimum_plan("whatsapp_reminders"))["name"]} plan or higher.')
            if not await whatsapp.account(user['org_id']):
                raise HTTPException(400, 'Connect your WhatsApp number first.')
        for channel in ('email', 'whatsapp'):
            if getattr(body, channel) is not None:
                settings[channel] = getattr(body, channel)
        if not any(auto.reminder_channels({'settings': settings})):
            raise HTTPException(400, 'Choose email, WhatsApp or both.')
    elif body.contact_email or body.email is not None or body.whatsapp is not None:
        raise HTTPException(400, 'This automation has no contact or channel settings.')
    update = {'enabled': body.enabled, 'settings': settings, 'updated_by': user['id'], 'updated_at': now.isoformat()}
    if body.enabled and not current.get('enabled'):
        update['enabled_at'] = now.isoformat()
    await db.automation_jobs.update_one({'org_id': user['org_id'], 'key': key}, {'$set': update, '$setOnInsert': {'created_at': now.isoformat()}}, upsert=True)
    action = 'automation.updated' if bool(current.get('enabled')) == body.enabled else 'automation.enabled' if body.enabled else 'automation.disabled'
    await audit(user['org_id'], user['id'], action, key)
    return next(item for item in (await _list(user)).items if item.key == key)


async def _next_run_date(org_id: str, now: datetime) -> tuple[datetime, date]:
    run_at = await auto.next_run_at('daily', org_id, now)
    return run_at, run_at.astimezone(auto.IST).date()


@router.get('/payment_reminders/upcoming', response_model=UpcomingReminders)
async def upcoming_reminders(user: dict = Depends(view_automations)):
    run_at, run_date = await _next_run_date(user['org_id'], datetime.now(timezone.utc))
    rows = await auto.plan_payment_reminders(user['org_id'], run_date)
    items = [UpcomingReminder(**{k: row[k] for k in UpcomingReminder.model_fields}) for row in rows]
    sending = sum(1 for item in items if item.will_send)
    return UpcomingReminders(run_at=run_at.isoformat(), run_date=run_date.isoformat(), sending=sending, held=len(items) - sending, items=items)


async def _thank_you_preview(org: dict) -> EmailPreview:
    """The latest recorded payment if there is one, else a clearly marked sample."""
    rows = await db.invoices.find({'org_id': org['id'], 'payments.0': {'$exists': True}}, {'_id': 0}).sort('updated_at', -1).limit(1).to_list(1)
    sample = not rows
    if sample:
        invoice = {'id': 'sample', 'number': 'INV/2026-27/0001', 'customer_id': '', 'customer_name': 'Sample Customer Pvt Ltd', 'total_paise': 1180000, 'paid_paise': 500000}
        payment = {'amount_paise': 500000, 'received_on': datetime.now(timezone.utc).date().isoformat()}
        customer = {'contact_person': 'Asha Kumar', 'email': 'asha@example.com'}
    else:
        invoice = rows[0]
        payment = invoice['payments'][-1]
        customer = await db.customers.find_one({'id': invoice['customer_id'], 'org_id': org['id']}, {'_id': 0, 'contact_person': 1, 'email': 1}) or {}
    remaining = invoice['total_paise'] - invoice['paid_paise']
    subject, html = await auto.render_thank_you(org, invoice, payment, customer, remaining, pay_token=invoice.get('pay_token') or ('preview' if remaining > 0 else None), token=None)
    return EmailPreview(subject=subject, html=html, to_label=f'{invoice["customer_name"]} <{customer.get("email", "")}> · from {org["name"]} via {EMAIL_FROM_NAME}', sample=sample)


@router.get('/{key}/preview', response_model=EmailPreview)
async def preview_email(key: AutomationKey, user: dict = Depends(view_automations)):
    now = datetime.now(timezone.utc)
    org = await db.organizations.find_one({'id': user['org_id']}, {'_id': 0, 'id': 1, 'name': 1})
    if key == 'weekly_summary':
        subject, html = await auto.render_weekly_summary(org, user.get('name', ''), now.astimezone(auto.IST).date(), token=None)
        return EmailPreview(subject=subject, html=html, to_label=user['email'], sample=False)
    if key == 'payment_receipts':
        return await _thank_you_preview(org)
    contact = await auto.contact_email_for(user['org_id'])
    _, run_date = await _next_run_date(user['org_id'], now)
    row = next((r for r in await auto.plan_payment_reminders(user['org_id'], run_date) if r['email']), None)
    sample = row is None
    if sample:
        row = {'number': 'INV/2026-27/0001', 'customer_name': 'Sample Customer Pvt Ltd', 'contact_person': 'Asha Kumar', 'email': 'asha@example.com',
               'due_date': (run_date - timedelta(days=7)).isoformat(), 'days_overdue': 7, 'total_paise': 1180000, 'balance_paise': 1180000,
               'stage': 'overdue_7', 'tone': 'friendly'}
    subject, html = await auto.render_payment_reminder(org, row, contact, token=None, pay_token=row.get('pay_token'))
    return EmailPreview(subject=subject, html=html, to_label=f'{row["customer_name"]} <{row["email"]}> · from {org["name"]} via {EMAIL_FROM_NAME}', sample=sample)


@router.get('/activity', response_model=AutomationActivity)
async def activity(user: dict = Depends(view_automations)):
    rows = await db.notifications.find(
        {'org_id': user['org_id'], 'channel': {'$in': ['email', 'whatsapp']}, 'automation': {'$in': list(auto.AUTOMATION_KEYS)}},
        {'_id': 0, 'html': 0, 'params': 0}).sort('created_at', -1).limit(50).to_list(50)
    deliveries = [DeliveryOut(id=r['id'], channel=r['channel'], kind=r['kind'], automation=r.get('automation'),
                              to=whatsapp.masked(r['to']) if r['channel'] == 'whatsapp' else r['to'], subject=r['subject'], status=r['status'],
                              attempts=r.get('attempts', 0), detail=r.get('last_error'), created_at=r['created_at'], sent_at=r.get('sent_at'),
                              next_attempt_at=_iso(r.get('next_attempt_at')) if r['status'] == 'queued' and r.get('attempts') else None,
                              wa_status=r.get('wa_status'))
                  for r in rows]
    runs = await db.automation_runs.find({'org_id': user['org_id']}, {'_id': 0}).sort('started_at', -1).limit(14).to_list(14)
    return AutomationActivity(deliveries=deliveries, runs=[
        RunOut(job=r['job'], period=r['period'], status=r['status'], at=_iso(r.get('finished_at') or r['started_at']), summary=_run_summary(r['job'], r.get('result') or {}))
        for r in runs])

