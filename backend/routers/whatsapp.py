"""WhatsApp reminders: connect the business's own WhatsApp number (Meta Embedded Signup), see its status and
this month's allowance, disconnect it, and Meta's signature-checked webhook (delivery receipts, STOP replies,
template reviews). Owners and admins connect and disconnect; accountants can look.
"""

import hmac
import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import PlainTextResponse

from lib import automations as auto, whatsapp
from lib.audit import audit
from lib.db import db
from lib.http_security import public_origin
from lib.plans import has_feature, minimum_plan, plan as plan_info
from lib.receivables import format_date, format_inr, today_ist
from lib.security import rate_limit
from lib.tenancy import manage_business, require_roles
from models.whatsapp import WhatsAppConnectIn, WhatsAppOut

router = APIRouter(prefix='/whatsapp', tags=['whatsapp'])
view_whatsapp = require_roles('owner', 'admin', 'accountant')


async def _sample_text(org_id: str) -> str:
    org = await db.organizations.find_one({'id': org_id}, {'_id': 0, 'name': 1}) or {}
    due = (today_ist() - timedelta(days=7)).isoformat()
    facts = {'greeting_name': 'Asha', 'business': org.get('name') or 'Your business', 'number': 'INV/2026-27/0042',
             'balance': format_inr(1180000), 'due_date': format_date(due), 'days_overdue': 7, 'timing': '7 days overdue'}
    return whatsapp.render_text(whatsapp.reminder_params(facts))


async def _out(user: dict) -> WhatsAppOut:
    org_id = user['org_id']
    now = datetime.now(timezone.utc)
    gw = whatsapp.client()
    plan_key = await auto.current_plan(org_id, now)
    acct = await whatsapp.account(org_id)
    if acct:
        acct = await whatsapp.refresh_template(acct)
    job = (await auto.jobs_for(org_id)).get('payment_reminders') or {}
    template = (acct or {}).get('template') or {}
    return WhatsAppOut(
        available=gw.configured, mode=whatsapp.mode(),
        app_id=gw.app_id if gw.configured else None, config_id=gw.config_id if gw.configured else None,
        graph_version=gw.version if gw.configured else None,
        entitled=has_feature(plan_key, 'whatsapp_reminders'), required_plan=plan_info(minimum_plan('whatsapp_reminders'))['name'],
        can_manage=user['role'] in ('owner', 'admin'), connected=bool(acct), status=(acct or {}).get('status'),
        display_phone=(acct or {}).get('display_phone') or None, verified_name=(acct or {}).get('verified_name') or None,
        keeps_app=bool((acct or {}).get('keeps_app')), template_status=template.get('status'), template_reason=template.get('reason'),
        connected_at=(acct or {}).get('connected_at'), error=(acct or {}).get('error'),
        allowance=whatsapp.allowance(plan_key), used_this_month=await whatsapp.used_this_month(org_id, now),
        customers_agreed=await db.customers.count_documents({'org_id': org_id, 'whatsapp_ok': True}),
        customers_total=await db.customers.count_documents({'org_id': org_id}),
        reminders_on=bool(job.get('enabled')) and auto.reminder_channels(job)[1],
        message_preview=await _sample_text(org_id),
    )


@router.get('', response_model=WhatsAppOut)
async def get_whatsapp(user: dict = Depends(view_whatsapp)):
    return await _out(user)


@router.post('/connect', response_model=WhatsAppOut, status_code=201)
async def connect(body: WhatsAppConnectIn, user: dict = Depends(manage_business)):
    if not whatsapp.available():
        raise HTTPException(503, "WhatsApp isn't set up on MAXIMUMOS yet. Email reminders work today.")
    plan_key = await auto.current_plan(user['org_id'], datetime.now(timezone.utc))
    if not has_feature(plan_key, 'whatsapp_reminders'):
        raise HTTPException(403, f'WhatsApp reminders need the {plan_info(minimum_plan("whatsapp_reminders"))["name"]} plan or higher.')
    await rate_limit(f'wa-connect:{user["org_id"]}', 10, 3600)
    if await db.whatsapp_accounts.find_one({'phone_number_id': body.phone_number_id, 'org_id': {'$ne': user['org_id']}}, {'_id': 1}):
        raise HTTPException(409, 'This WhatsApp number is already connected to another business on MAXIMUMOS.')
    try:
        acct = await whatsapp.connect(user['org_id'], user['id'], code=body.code, waba_id=body.waba_id, phone_number_id=body.phone_number_id,
                                      keeps_app=body.keeps_app, origin=public_origin())
    except whatsapp.WhatsAppError as exc:
        await audit(user['org_id'], user['id'], 'whatsapp.connect_failed', str(exc)[:120])
        raise HTTPException(502, f"WhatsApp couldn't finish connecting: {exc}") from exc
    await audit(user['org_id'], user['id'], 'whatsapp.connected', f'{acct["display_phone"]} · {acct["verified_name"]}'.strip(' ·'))
    return await _out(user)


@router.post('/disconnect', response_model=WhatsAppOut)
async def disconnect(user: dict = Depends(manage_business)):
    acct = await whatsapp.disconnect(user['org_id'])
    if not acct:
        raise HTTPException(404, 'No WhatsApp number is connected.')
    # Reminders keep going by email: turn WhatsApp off, and email back on if it was the only channel.
    await db.automation_jobs.update_one({'org_id': user['org_id'], 'key': 'payment_reminders'},
                                        {'$set': {'settings.whatsapp': False, 'settings.email': True, 'updated_at': datetime.now(timezone.utc).isoformat()}})
    await audit(user['org_id'], user['id'], 'whatsapp.disconnected', acct.get('display_phone') or '')
    return await _out(user)


# ---------- Meta webhooks (no session: authenticated by Meta's signature) ----------

@router.get('/webhook', response_class=PlainTextResponse)
async def verify_webhook(request: Request):
    gw = whatsapp.client()
    params = request.query_params
    token = params.get('hub.verify_token', '')
    if not gw.configured or params.get('hub.mode') != 'subscribe' or not hmac.compare_digest(token, gw.verify_token):
        raise HTTPException(403, 'Webhook verification failed')
    return PlainTextResponse(params.get('hub.challenge', '')[:200])


@router.post('/webhook')
async def receive_webhook(request: Request):
    gw = whatsapp.client()
    if not gw.configured:
        raise HTTPException(503, 'WhatsApp is not configured')
    raw = await request.body()
    if len(raw) > whatsapp.MAX_WEBHOOK_BYTES:
        raise HTTPException(413, 'Payload too large')
    if not gw.signature_valid(raw, request.headers.get('x-hub-signature-256', '')):
        raise HTTPException(400, 'Invalid signature')
    try:
        payload = json.loads(raw)
    except ValueError as exc:
        raise HTTPException(400, 'Invalid JSON') from exc
    return {'status': 'ok', **await whatsapp.handle_webhook(payload if isinstance(payload, dict) else {})}
