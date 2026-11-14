"""Admin console API (mounted at /api/admin). Platform staff only — see lib/admin_auth.py.

Read-only by default: lists show only what's needed to find a business or person (emails masked).
Opening one business's details needs a written reason, creates a 30-minute access grant, and is shown
to that business in its own Settings → Security activity. Every change is audit-logged with a reason.
"""

import re
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query

from lib import admin_health, admin_metrics, backups, billing_tasks, entitlements, erasure, launch, notify, platform_config, razorpay, user_mfa
from lib.admin_auth import ACCESS_MINUTES, ROLE_LABELS, active_access, admin_audit, require_admin
from lib.ai_gateway import current_period
from lib.ai_provider import AIConfig
from lib.audit import audit
from lib.automation_rules import mask_email
from lib.billing import SWITCH_OPEN, history_entry, resolve
from lib.db import db
from lib.plans import catalog, plan as plan_info
from lib.receivables import format_date, format_inr, resolved_status, summarise, today_ist
from models.admin import (
    AccessOut, AdminCreateIn, AdminRoleIn, AdminRow, AiUsageOut, AuditRow, BackupRun, BackupsOut, CompIn, ConfigIn, ConfigOut, EraseIn, ExtendTrialIn, HealthOut, LaunchOut, OrgDetailOut,
    OrgListOut, OverviewOut, ReasonIn, RefundIn, RevenueOut, SuspendIn, UserListOut,
)
from models.auth import MessageOut

router = APIRouter(tags=['admin'])
any_admin = require_admin('support', 'billing')
support = require_admin('support')
billing = require_admin('billing')
super_only = require_admin()
PAGE = 25
HISTORY_LIMIT = 50


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _search(q: str):
    return re.compile(re.escape(q.strip()[:80]), re.IGNORECASE)


async def _org_or_404(org_id: str) -> dict:
    org = await db.organizations.find_one({'id': org_id}, {'_id': 0})
    if not org:
        raise HTTPException(404, 'Business not found')
    return org


async def _owners(org_ids: list[str]) -> dict[str, dict]:
    rows = await db.memberships.find({'org_id': {'$in': org_ids}, 'role': 'owner'}, {'_id': 0, 'org_id': 1, 'user_id': 1}).to_list(len(org_ids) + 10)
    users = {u['id']: u for u in await db.users.find({'id': {'$in': [r['user_id'] for r in rows]}}, {'_id': 0, 'id': 1, 'name': 1, 'email': 1}).to_list(len(rows) + 10)}
    return {r['org_id']: users[r['user_id']] for r in rows if r['user_id'] in users}


async def _member_counts(org_ids: list[str]) -> dict[str, int]:
    rows = await db.memberships.aggregate([{'$match': {'org_id': {'$in': org_ids}}}, {'$group': {'_id': '$org_id', 'n': {'$sum': 1}}}]).to_list(len(org_ids) + 10)
    return {r['_id']: r['n'] for r in rows}


async def _push_history(org_id: str, event: str, detail: str, extra_set: dict | None = None) -> None:
    update = {'$push': {'history': {'$each': [history_entry(event, detail)], '$slice': -HISTORY_LIMIT}}}
    if extra_set:
        update['$set'] = extra_set
    await db.subscriptions.update_one({'org_id': org_id}, update, upsert=True)


async def _tell_owner(org_id: str, title: str, detail: str) -> None:
    await notify.safe_notify_members(org_id, 'billing', title, detail, '/app/settings?tab=billing', dedupe=f'admin:{uuid.uuid4()}')


# ======================= overview =======================

@router.get('/overview', response_model=OverviewOut)
async def overview(admin: dict = Depends(any_admin)):
    now, today = utcnow(), today_ist()
    orgs = await db.organizations.find({}, {'_id': 0, 'id': 1, 'created_at': 1}).to_list(100000)
    subs = await db.subscriptions.find({}, {'_id': 0}).to_list(100000)
    summary = admin_metrics.subscription_summary(subs, [o['id'] for o in orgs], now)
    bills = await db.platform_bills.find({'issue_date': {'$gte': admin_metrics.month_keys(today, 6)[0] + '-01'}}, {'_id': 0, 'kind': 1, 'issue_date': 1, 'total_paise': 1}).to_list(100000)
    period = current_period()
    ai = await db.ai_usage_counters.aggregate([{'$match': {'period': period}}, {'$group': {'_id': None, 'requests': {'$sum': '$requests'}, 'cost': {'$sum': '$cost_micros_inr'}}}]).to_list(1)
    active = await db.audit_logs.distinct('org_id', {'at': {'$gte': (now - timedelta(days=7)).isoformat()}})
    health = await admin_health.checks(now)
    return {
        'as_of': now.isoformat(), 'businesses': len(orgs), 'users': await db.users.count_documents({}), 'active_7d': len([o for o in active if o]),
        **{k: summary[k] for k in ('paying', 'trials', 'complimentary', 'mrr_paise', 'arr_paise', 'plan_mix')},
        'churn_30d_pct': admin_metrics.churn_30d_pct(subs, now), 'trial_conversion_pct': admin_metrics.trial_conversion_pct(subs, now),
        'signups': admin_metrics.weekly_signups([o.get('created_at') for o in orgs], today), 'revenue': admin_metrics.revenue_by_month(bills, today),
        'ai_cost_micros_inr': int(ai[0]['cost']) if ai else 0, 'ai_requests': int(ai[0]['requests']) if ai else 0,
        'open_tickets': await db.support_tickets.count_documents({'status': 'open'}),
        'health': {'status': health['status'], 'problems': [c for c in health['checks'] if c['status'] != 'ok']},
    }


# ======================= businesses =======================

@router.get('/organizations', response_model=OrgListOut)
async def list_organizations(q: str = '', status: str = Query('all', pattern='^(all|paying|trial|free|complimentary|past_due|suspended)$'),
                             page: int = Query(1, ge=1, le=1000), admin: dict = Depends(any_admin)):
    query: dict = {}
    if q.strip():
        user = await db.users.find_one({'email': q.strip().lower()}, {'_id': 0, 'id': 1})
        ids = [m['org_id'] for m in await db.memberships.find({'user_id': user['id']}, {'_id': 0, 'org_id': 1}).to_list(200)] if user else []
        query = {'$or': [{'name': _search(q)}, {'id': {'$in': ids}}, {'gstin': q.strip().upper()}]}
    if status == 'suspended':
        query['suspension'] = {'$ne': None}
    orgs = await db.organizations.find(query, {'_id': 0, 'id': 1, 'name': 1, 'created_at': 1, 'business_type': 1, 'suspension': 1}).sort('created_at', -1).limit(100000).to_list(100000)
    subs = {s['org_id']: s for s in await db.subscriptions.find({'org_id': {'$in': [o['id'] for o in orgs]}}, {'_id': 0}).to_list(100000)}
    now = utcnow()
    rows = []
    for org in orgs:
        state = resolve(subs.get(org['id']), now)
        bucket = ('complimentary' if state['phase'] == 'complimentary' else 'past_due' if state['base_phase'] == 'past_due'
                  else 'paying' if admin_metrics.is_paying(state) else 'trial' if state['phase'] in ('trial', 'trial_converting') else 'free')
        if status in ('all', 'suspended') or status == bucket or (status == 'paying' and bucket == 'past_due'):
            rows.append((org, state))
    total = len(rows)
    rows = rows[(page - 1) * PAGE: page * PAGE]
    ids = [org['id'] for org, _ in rows]
    owners, members = await _owners(ids), await _member_counts(ids)
    return {'total': total, 'items': [{
        'id': org['id'], 'name': org['name'], 'plan': state['plan'], 'phase': state['phase'], 'created_at': org.get('created_at', ''),
        'members': members.get(org['id'], 0), 'owner_name': owners.get(org['id'], {}).get('name', ''),
        'owner_email': mask_email(owners.get(org['id'], {}).get('email', '')), 'suspended': bool(org.get('suspension')), 'business_type': org.get('business_type', ''),
    } for org, state in rows]}


@router.get('/organizations/{org_id}/access', response_model=AccessOut)
async def access_status(org_id: str, admin: dict = Depends(any_admin)):
    org = await _org_or_404(org_id)
    grant = await active_access(admin, org_id)
    return {'org_id': org_id, 'name': org['name'], 'active': bool(grant), 'expires_at': grant['expires_at'] if grant else None}


@router.post('/organizations/{org_id}/access', response_model=AccessOut)
async def open_access(org_id: str, body: ReasonIn, admin: dict = Depends(any_admin)):
    org = await _org_or_404(org_id)
    expires = utcnow() + timedelta(minutes=ACCESS_MINUTES)
    await db.admin_access_grants.insert_one({'id': str(uuid.uuid4()), 'admin_user_id': admin['user_id'], 'org_id': org_id, 'reason': body.reason,
                                             'created_at': utcnow().isoformat(), 'expires_at': expires.isoformat()})
    await admin_audit(admin, 'org.access_opened', target_type='organization', target_id=org_id, org_id=org_id, reason=body.reason, detail=org['name'])
    # Transparency: the business sees support access in Settings → Security activity.
    await audit(org_id, None, 'support.access', f'MAXIMUMOS support ({ROLE_LABELS[admin["role"]]}) opened your business details: {body.reason}')
    return {'org_id': org_id, 'name': org['name'], 'active': True, 'expires_at': expires.isoformat()}


@router.get('/organizations/{org_id}', response_model=OrgDetailOut)
async def organization_detail(org_id: str, admin: dict = Depends(any_admin)):
    org = await _org_or_404(org_id)
    grant = await active_access(admin, org_id)
    if not grant:
        raise HTTPException(403, 'Give a reason to open this business (access lasts 30 minutes).')
    now, today = utcnow(), today_ist()
    sub = await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0}) or {}
    state = resolve(sub, now)
    memberships = await db.memberships.find({'org_id': org_id}, {'_id': 0}).to_list(200)
    users = {u['id']: u for u in await db.users.find({'id': {'$in': [m['user_id'] for m in memberships]}}, {'_id': 0, 'id': 1, 'name': 1, 'email': 1, 'disabled': 1}).to_list(200)}
    invoices = await db.invoices.find({'org_id': org_id}, {'_id': 0, 'lines': 0, 'reminders': 0}).sort('issue_date', -1).limit(10000).to_list(10000)
    expenses = await db.expenses.find({'org_id': org_id}, {'_id': 0, 'amount_paise': 1, 'gst_paise': 1}).to_list(10000)
    totals = summarise(invoices, expenses, today)
    email_problems = await db.notifications.find({'org_id': org_id, 'channel': 'email', 'status': {'$in': ['failed', 'skipped']}},
                                                 {'_id': 0, 'kind': 1, 'to': 1, 'status': 1, 'last_error': 1, 'created_at': 1}).sort('created_at', -1).limit(20).to_list(20)
    await admin_audit(admin, 'org.viewed', target_type='organization', target_id=org_id, org_id=org_id, reason=grant['reason'], detail=org['name'])
    return {
        'id': org_id, 'name': org['name'], 'legal_name': org.get('legal_name', ''), 'gstin': org.get('gstin'), 'state_code': org.get('state_code', ''),
        'city': org.get('city', ''), 'business_type': org.get('business_type', ''), 'created_at': org.get('created_at', ''), 'suspension': org.get('suspension'),
        'subscription': {**state, 'plan_name': plan_info(state['plan'])['name'], 'autopay': sub.get('autopay'), 'switch': sub.get('switch'), 'comp': sub.get('comp'),
                         'trial': sub.get('trial'), 'last_payment': sub.get('last_payment'), 'current_period_end': sub.get('current_period_end'),
                         'history': list(reversed(sub.get('history') or []))[:15]},
        'usage': await entitlements.usage_snapshot(org_id, state['plan']),
        'members': [{'user_id': m['user_id'], 'name': users.get(m['user_id'], {}).get('name', ''), 'email': users.get(m['user_id'], {}).get('email', ''),
                     'role': m['role'], 'disabled': bool(users.get(m['user_id'], {}).get('disabled')), 'joined': str(m.get('created_at', ''))} for m in memberships],
        'counts': {'customers': await db.customers.count_documents({'org_id': org_id}), 'invoices': len(invoices),
                   'open_invoices': sum(1 for i in invoices if resolved_status(i, today) not in ('draft', 'paid')), 'expenses': len(expenses),
                   'tickets': await db.support_tickets.count_documents({'org_id': org_id})},
        'totals': {k: totals[k] for k in ('billed_paise', 'collected_paise', 'outstanding_paise', 'overdue_paise', 'expenses_paise')},
        'recent_invoices': [{'number': i['number'], 'status': resolved_status(i, today), 'total_paise': i['total_paise'], 'issue_date': i['issue_date'],
                             'due_date': i['due_date']} for i in invoices[:10]],
        'bills': await db.platform_bills.find({'org_id': org_id}, {'_id': 0, 'id': 1, 'kind': 1, 'title': 1, 'number': 1, 'issue_date': 1, 'total_paise': 1,
                                                                   'original_bill_id': 1, 'payment_id': 1}).sort('issued_at', -1).limit(50).to_list(50),
        'billing_tasks': await db.billing_tasks.find({'org_id': org_id}, {'_id': 0, 'id': 1, 'kind': 1, 'status': 1, 'attempts': 1, 'last_error': 1, 'created_at': 1,
                                                                          'result': 1}).sort('created_at', -1).limit(10).to_list(10),
        'email_problems': [{**row, 'to': mask_email(row.get('to', ''))} for row in email_problems],
        'activity': await db.audit_logs.find({'org_id': org_id}, {'_id': 0, 'action': 1, 'detail': 1, 'at': 1}).sort('at', -1).limit(20).to_list(20),
        'access_expires_at': grant['expires_at'],
    }


@router.post('/organizations/{org_id}/suspend', response_model=MessageOut)
async def suspend(org_id: str, body: SuspendIn, admin: dict = Depends(support)):
    org = await _org_or_404(org_id)
    if org.get('suspension'):
        raise HTTPException(409, 'This business is already suspended.')
    await db.organizations.update_one({'id': org_id}, {'$set': {'suspension': {'at': utcnow().isoformat(), 'by': admin['email'], 'reason': body.reason,
                                                                               'message': ' '.join(body.message.split())}}})
    await admin_audit(admin, 'org.suspended', target_type='organization', target_id=org_id, org_id=org_id, reason=body.reason, detail=org['name'])
    await audit(org_id, None, 'support.suspended', 'MAXIMUMOS suspended this business')
    return MessageOut(message=f'{org["name"]} is suspended. Its team can still sign in, see the notice and contact support.')


@router.post('/organizations/{org_id}/restore', response_model=MessageOut)
async def restore(org_id: str, body: ReasonIn, admin: dict = Depends(support)):
    org = await _org_or_404(org_id)
    if not org.get('suspension'):
        raise HTTPException(409, "This business isn't suspended.")
    await db.organizations.update_one({'id': org_id}, {'$set': {'suspension': None}})
    await admin_audit(admin, 'org.restored', target_type='organization', target_id=org_id, org_id=org_id, reason=body.reason, detail=org['name'])
    await audit(org_id, None, 'support.restored', 'MAXIMUMOS restored this business')
    return MessageOut(message=f'{org["name"]} is active again.')


@router.post('/organizations/{org_id}/extend-trial', response_model=MessageOut)
async def extend_trial(org_id: str, body: ExtendTrialIn, admin: dict = Depends(billing)):
    org = await _org_or_404(org_id)
    sub = await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0}) or {}
    state = resolve(sub, utcnow())
    if not sub.get('trial') or sub.get('status') != 'trialing' or admin_metrics.is_paying(state):
        raise HTTPException(409, 'Only a business on (or just after) its free trial can get extra trial days.')
    ends = max(utcnow(), datetime.fromisoformat(sub['trial']['ends_at'])) + timedelta(days=body.days)
    await _push_history(org_id, 'support.trial_extended', f'+{body.days} days by MAXIMUMOS', {'trial.ends_at': ends.isoformat()})
    await admin_audit(admin, 'subscription.trial_extended', target_type='organization', target_id=org_id, org_id=org_id, reason=body.reason, detail=f'+{body.days} days')
    await _tell_owner(org_id, 'Your free trial was extended', f'MAXIMUMOS added {body.days} day(s). Your trial now ends on {format_date(ends.isoformat())}.')
    return MessageOut(message=f'Trial for {org["name"]} now ends on {format_date(ends.isoformat())}.')


@router.post('/organizations/{org_id}/comp', response_model=MessageOut)
async def give_comp(org_id: str, body: CompIn, admin: dict = Depends(billing)):
    org = await _org_or_404(org_id)
    today = today_ist()
    if not today < body.until <= today + timedelta(days=366):
        raise HTTPException(422, 'Choose an end date between tomorrow and one year from now.')
    until = datetime.combine(body.until, datetime.min.time(), tzinfo=timezone(timedelta(hours=5, minutes=30))) + timedelta(days=1)  # through the end of that IST day
    comp = {'plan': body.plan, 'until': until.astimezone(timezone.utc).isoformat(), 'by': admin['email'], 'reason': body.reason, 'at': utcnow().isoformat()}
    await _push_history(org_id, 'support.comp_given', f'{plan_info(body.plan)["name"]} free until {format_date(body.until.isoformat())}', {'comp': comp})
    await admin_audit(admin, 'subscription.comp_given', target_type='organization', target_id=org_id, org_id=org_id, reason=body.reason,
                      detail=f'{body.plan} until {body.until.isoformat()}')
    await _tell_owner(org_id, f'{plan_info(body.plan)["name"]} is on us', f'MAXIMUMOS gave your business {plan_info(body.plan)["name"]} free until {format_date(body.until.isoformat())}.')
    return MessageOut(message=f'{org["name"]} has {plan_info(body.plan)["name"]} free until {format_date(body.until.isoformat())}.')


@router.post('/organizations/{org_id}/comp/end', response_model=MessageOut)
async def end_comp(org_id: str, body: ReasonIn, admin: dict = Depends(billing)):
    org = await _org_or_404(org_id)
    sub = await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0, 'comp': 1}) or {}
    if not sub.get('comp'):
        raise HTTPException(409, 'This business has no complimentary plan.')
    await _push_history(org_id, 'support.comp_ended', 'Complimentary plan ended by MAXIMUMOS', {'comp': None})
    await admin_audit(admin, 'subscription.comp_ended', target_type='organization', target_id=org_id, org_id=org_id, reason=body.reason)
    return MessageOut(message=f'Complimentary plan for {org["name"]} ended.')


@router.post('/organizations/{org_id}/cancel-autopay', response_model=MessageOut)
async def cancel_autopay(org_id: str, body: ReasonIn, admin: dict = Depends(billing)):
    org = await _org_or_404(org_id)
    sub = await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0}) or {}
    state, autopay, switch = resolve(sub, utcnow()), sub.get('autopay') or {}, sub.get('switch') or {}
    paid = state['base_phase'] in ('active', 'past_due')
    if not paid and autopay.get('status') not in ('pending', 'authorized'):
        raise HTTPException(409, 'There is no autopay to cancel.')
    gw = razorpay.gateway()
    if autopay.get('gateway_subscription_id') and autopay.get('gateway') == gw.name and autopay.get('status') != 'cancelled':
        try:
            await gw.cancel_subscription(autopay['gateway_subscription_id'], at_cycle_end=paid)
        except razorpay.GatewayError as exc:
            raise HTTPException(502, "Couldn't reach Razorpay. Nothing was cancelled — try again.") from exc
    update = {'status': 'cancelled', 'cancel_at_period_end': True, 'autopay.status': 'cancelled'} if paid else {'autopay.status': 'cancelled'}
    if switch.get('status') in SWITCH_OPEN:
        await billing_tasks.queue(org_id, 'cancel_subscription', {'subscription_id': switch['gateway_subscription_id'], 'at_cycle_end': False},
                                  f'cancel:{switch["gateway_subscription_id"]}')
        update['switch'] = None
    await _push_history(org_id, 'support.autopay_cancelled', 'Cancelled by MAXIMUMOS support', update)
    await admin_audit(admin, 'subscription.autopay_cancelled', target_type='organization', target_id=org_id, org_id=org_id, reason=body.reason)
    await _tell_owner(org_id, 'Autopay was cancelled', 'MAXIMUMOS support cancelled your autopay as requested. You will not be charged again.')
    return MessageOut(message=f'Autopay for {org["name"]} is cancelled' + (f'; the plan stays until {format_date(state["access_until"])}.' if paid and state['access_until'] else '.'))


@router.post('/bills/{bill_id}/refund', response_model=MessageOut)
async def refund_bill(bill_id: str, body: RefundIn, admin: dict = Depends(billing)):
    bill = await db.platform_bills.find_one({'id': bill_id}, {'_id': 0})
    if not bill or bill['kind'] != 'invoice' or not bill.get('payment_id'):
        raise HTTPException(404, 'Bill not found')
    refunded = sum(n['total_paise'] for n in await db.platform_bills.find({'original_bill_id': bill_id}, {'_id': 0, 'total_paise': 1}).to_list(50))
    in_flight = sum(int(t['params']['amount_paise']) for t in await db.billing_tasks.find(
        {'kind': 'refund', 'params.payment_id': bill['payment_id'], 'status': {'$in': ['pending', 'running']}}, {'_id': 0, 'params': 1}).to_list(50))
    left = bill['total_paise'] - refunded - in_flight
    if body.amount_paise > left:
        raise HTTPException(422, f'At most {format_inr(max(left, 0))} can still be refunded on {bill["number"]}.')
    reason = f'Refund from MAXIMUMOS support: {body.reason}'
    task = await billing_tasks.queue(bill['org_id'], 'refund', {'payment_id': bill['payment_id'], 'paid_paise': bill['total_paise'], 'amount_paise': body.amount_paise,
                                                                'subscription_id': None, 'reason': reason}, f'refund:admin:{bill_id}:{uuid.uuid4().hex[:8]}')
    await admin_audit(admin, 'billing.refund', target_type='bill', target_id=bill_id, org_id=bill['org_id'], reason=body.reason,
                      detail=f'{format_inr(body.amount_paise)} on {bill["number"]} · {task["status"]}')
    if task['status'] == 'done':
        return MessageOut(message=f'Refunded {format_inr(body.amount_paise)} on {bill["number"]}. A credit note was issued.')
    return MessageOut(message=f'Refund of {format_inr(body.amount_paise)} is queued and will retry automatically ({task.get("last_error") or "waiting"}).')


# ======================= users =======================

@router.get('/users', response_model=UserListOut)
async def list_users(q: str = '', page: int = Query(1, ge=1, le=1000), admin: dict = Depends(any_admin)):
    exact = q.strip().lower()
    query = {'$or': [{'name': _search(q)}, {'email': exact}]} if exact else {}
    total = await db.users.count_documents(query)
    users = await db.users.find(query, {'_id': 0, 'id': 1, 'name': 1, 'email': 1, 'email_verified': 1, 'disabled': 1, 'created_at': 1, 'mfa_enabled': 1}) \
        .sort('created_at', -1).skip((page - 1) * PAGE).limit(PAGE).to_list(PAGE)
    ids = [u['id'] for u in users]
    counts = {r['_id']: r['n'] for r in await db.memberships.aggregate([{'$match': {'user_id': {'$in': ids}}}, {'$group': {'_id': '$user_id', 'n': {'$sum': 1}}}]).to_list(PAGE)}
    admins = {a['user_id'] for a in await db.platform_admins.find({'user_id': {'$in': ids}, 'active': True}, {'_id': 0, 'user_id': 1}).to_list(PAGE)}
    return {'total': total, 'items': [{'id': u['id'], 'name': u.get('name', ''), 'email': u['email'] if u['email'] == exact else mask_email(u['email']),
                                       'email_verified': bool(u.get('email_verified')), 'disabled': bool(u.get('disabled')), 'created_at': str(u.get('created_at', '')),
                                       'businesses': counts.get(u['id'], 0), 'is_admin': u['id'] in admins, 'two_step': bool(u.get('mfa_enabled'))} for u in users]}


async def _user_or_404(user_id: str) -> dict:
    user = await db.users.find_one({'id': user_id}, {'_id': 0, 'id': 1, 'email': 1, 'disabled': 1})
    if not user:
        raise HTTPException(404, 'User not found')
    return user


async def _guard_admin_target(admin: dict, user_id: str) -> None:
    if user_id == admin['user_id']:
        raise HTTPException(409, "You can't do this to your own account.")
    if await db.platform_admins.find_one({'user_id': user_id, 'active': True}) and admin['role'] != 'super_admin':
        raise HTTPException(403, 'Only a super admin can act on another admin.')


@router.post('/users/{user_id}/disable', response_model=MessageOut)
async def disable_user(user_id: str, body: ReasonIn, admin: dict = Depends(support)):
    user = await _user_or_404(user_id)
    await _guard_admin_target(admin, user_id)
    await db.users.update_one({'id': user_id}, {'$set': {'disabled': {'at': utcnow().isoformat(), 'by': admin['email'], 'reason': body.reason}}, '$inc': {'token_version': 1}})
    await db.sessions.delete_many({'user_id': user_id})
    await db.admin_sessions.delete_many({'user_id': user_id})
    await admin_audit(admin, 'user.disabled', target_type='user', target_id=user_id, reason=body.reason, detail=mask_email(user['email']))
    return MessageOut(message='Account disabled and signed out everywhere.')


@router.post('/users/{user_id}/enable', response_model=MessageOut)
async def enable_user(user_id: str, body: ReasonIn, admin: dict = Depends(support)):
    user = await _user_or_404(user_id)
    if not user.get('disabled'):
        raise HTTPException(409, "This account isn't disabled.")
    await db.users.update_one({'id': user_id}, {'$set': {'disabled': None}})
    await admin_audit(admin, 'user.enabled', target_type='user', target_id=user_id, reason=body.reason, detail=mask_email(user['email']))
    return MessageOut(message='Account enabled. They can sign in again.')


@router.post('/users/{user_id}/sign-out', response_model=MessageOut)
async def sign_out_user(user_id: str, body: ReasonIn, admin: dict = Depends(support)):
    user = await _user_or_404(user_id)
    await _guard_admin_target(admin, user_id)
    await db.users.update_one({'id': user_id}, {'$inc': {'token_version': 1}})
    await db.sessions.delete_many({'user_id': user_id})
    await admin_audit(admin, 'user.signed_out', target_type='user', target_id=user_id, reason=body.reason, detail=mask_email(user['email']))
    return MessageOut(message='Signed out of every device.')


@router.post('/users/{user_id}/reset-two-step', response_model=MessageOut)
async def reset_user_two_step(user_id: str, body: ReasonIn, admin: dict = Depends(support)):
    """For someone who lost their phone and their recovery codes. Check who they are first (the reason is recorded)."""
    user = await _user_or_404(user_id)
    await _guard_admin_target(admin, user_id)
    if not (await db.users.find_one({'id': user_id}, {'_id': 0, 'mfa_enabled': 1}) or {}).get('mfa_enabled'):
        raise HTTPException(409, "Two-step sign-in isn't on for this account.")
    await user_mfa.turn_off(user_id)
    await db.mfa_pending.delete_many({'user_id': user_id})
    await admin_audit(admin, 'user.two_step_reset', target_type='user', target_id=user_id, reason=body.reason, detail=mask_email(user['email']))
    for m in await db.memberships.find({'user_id': user_id}, {'_id': 0, 'org_id': 1}).to_list(50):
        await audit(m['org_id'], user_id, 'mfa.reset_by_support', 'MAXIMUMOS support turned off two-step sign-in at their request')
    return MessageOut(message='Two-step sign-in is off. They can sign in with their password and set it up again.')


# ======================= erasure requests (super admin; DPDP Act) =======================

@router.post('/organizations/{org_id}/close', response_model=MessageOut)
async def close_business(org_id: str, body: EraseIn, admin: dict = Depends(super_only)):
    org = await _org_or_404(org_id)
    if org.get('closed'):
        raise HTTPException(409, 'This business is already closed.')
    if ' '.join(body.confirm.split()).lower() != ' '.join(org['name'].split()).lower():
        raise HTTPException(400, 'Type the business name exactly to confirm.')
    sub = await db.subscriptions.find_one({'org_id': org_id}, {'_id': 0}) or {}
    gw = razorpay.gateway()
    for part in ('autopay', 'switch'):  # stop every mandate first: nothing may be charged after closing
        row = sub.get(part) or {}
        if row.get('gateway_subscription_id') and row.get('gateway') == gw.name and row.get('status') in ('pending', 'authorized', 'active'):
            await billing_tasks.queue(org_id, 'cancel_subscription', {'subscription_id': row['gateway_subscription_id'], 'at_cycle_end': False},
                                      f'cancel:{row["gateway_subscription_id"]}')
    await db.subscriptions.update_one({'org_id': org_id}, {'$set': {'status': 'cancelled', 'cancel_at_period_end': True, 'autopay.status': 'cancelled', 'switch': None}})
    result = await erasure.close_business(org_id, by=admin['email'], reason=body.reason)
    await admin_audit(admin, 'org.closed_erased', target_type='organization', target_id=org_id, org_id=org_id, reason=body.reason,
                      detail=f'{org["name"]}: ' + ', '.join(f'{k} {v}' for k, v in result['deleted'].items() if v))
    await audit(org_id, None, 'support.closed', f"Closed and personal data erased at the owner's request; financial records kept until {result['retain_until']}")
    return MessageOut(message=f'{org["name"]} is closed. Personal data is erased; financial records are kept until {format_date(result["retain_until"])}.')


@router.post('/users/{user_id}/erase', response_model=MessageOut)
async def erase_user(user_id: str, body: EraseIn, admin: dict = Depends(super_only)):
    user = await _user_or_404(user_id)
    await _guard_admin_target(admin, user_id)
    if user.get('erased'):
        raise HTTPException(409, 'This person was already erased.')
    if body.confirm.strip().lower() != user['email'].lower():
        raise HTTPException(400, "Type the person's email address exactly to confirm.")
    if await db.platform_admins.find_one({'user_id': user_id, 'active': True}):
        raise HTTPException(409, 'Remove their MAXIMUMOS admin access first (Settings → Admins).')
    blocking = await erasure.blocking_businesses(user_id)
    if blocking:
        raise HTTPException(409, f'They are the only owner of {", ".join(blocking)}. Close that business first, or ask them to make someone else owner.')
    result = await erasure.erase_user(user_id, by=admin['email'], reason=body.reason)
    await db.admin_sessions.delete_many({'user_id': user_id})
    await admin_audit(admin, 'user.erased', target_type='user', target_id=user_id, reason=body.reason,
                      detail=mask_email(user['email']) + ': ' + ', '.join(f'{k} {v}' for k, v in result['deleted'].items() if v))
    return MessageOut(message='Personal data erased. The account can no longer be used.')


# ======================= revenue, AI, health =======================

def _row(org_names: dict, sub: dict, **extra) -> dict:
    return {'org_id': sub['org_id'], 'name': org_names.get(sub['org_id'], ''), **extra}


@router.get('/revenue', response_model=RevenueOut)
async def revenue(admin: dict = Depends(billing)):
    now, today = utcnow(), today_ist()
    orgs = await db.organizations.find({}, {'_id': 0, 'id': 1, 'name': 1}).to_list(100000)
    names = {o['id']: o['name'] for o in orgs}
    subs = await db.subscriptions.find({}, {'_id': 0}).to_list(100000)
    summary = admin_metrics.subscription_summary(subs, list(names), now)
    bills = await db.platform_bills.find({'issue_date': {'$gte': admin_metrics.month_keys(today, 12)[0] + '-01'}}, {'_id': 0, 'kind': 1, 'issue_date': 1, 'total_paise': 1}).to_list(100000)
    past_due, cancelling, ending = [], [], []
    for sub in subs:
        state = resolve(sub, now)
        if state['base_phase'] == 'past_due':
            past_due.append(_row(names, sub, plan=state['base_plan'], until=state.get('grace_until')))
        elif state['base_phase'] == 'cancelled' and admin_metrics.is_paying(state):
            cancelling.append(_row(names, sub, plan=state['base_plan'], until=state.get('access_until')))
        if state['phase'] == 'trial' and state.get('trial_days_left') is not None and state['trial_days_left'] <= 3 and state.get('autopay_status') != 'authorized':
            ending.append(_row(names, sub, plan=state['plan'], until=state.get('trial_ends_at')))
    failed = await db.billing_tasks.find({'status': 'failed'}, {'_id': 0, 'id': 1, 'org_id': 1, 'kind': 1, 'last_error': 1, 'attempts': 1, 'created_at': 1}).sort('created_at', -1).limit(50).to_list(50)
    return {'as_of': now.isoformat(), **{k: summary[k] for k in ('mrr_paise', 'arr_paise', 'mrr_cancelling_paise', 'paying_by_plan', 'trials')},
            'trial_conversion_pct': admin_metrics.trial_conversion_pct(subs, now), 'churn_30d_pct': admin_metrics.churn_30d_pct(subs, now),
            'revenue': admin_metrics.revenue_by_month(bills, today, 12), 'past_due': past_due, 'cancelling': cancelling, 'trials_ending': ending,
            'failed_tasks': [{**t, 'name': names.get(t['org_id'], '')} for t in failed]}


@router.get('/ai-usage', response_model=AiUsageOut)
async def ai_usage(period: str = Query('', pattern=r'^(\d{4}-\d{2})?$'), admin: dict = Depends(any_admin)):
    period = period or current_period()
    match = {'$match': {'period': period}}

    def group(key):
        return [match, {'$group': {'_id': key, 'requests': {'$sum': 1}, 'ok': {'$sum': {'$cond': [{'$eq': ['$status', 'ok']}, 1, 0]}},
                                   'failed': {'$sum': {'$cond': [{'$eq': ['$status', 'failed']}, 1, 0]}}, 'input_tokens': {'$sum': '$input_tokens'},
                                   'output_tokens': {'$sum': '$output_tokens'}, 'cost': {'$sum': '$cost_micros_inr'}}}]

    def tidy(rows, label):
        return sorted(({label: r['_id'] or 'unknown', 'requests': r['requests'], 'ok': r['ok'], 'failed': r['failed'], 'input_tokens': int(r['input_tokens'] or 0),
                        'output_tokens': int(r['output_tokens'] or 0), 'cost_micros_inr': int(r['cost'] or 0)} for r in rows), key=lambda r: -r['cost_micros_inr'])

    by_model = tidy(await db.ai_usage.aggregate(group('$model')).to_list(100), 'model')
    by_feature = tidy(await db.ai_usage.aggregate(group('$feature')).to_list(100), 'feature')
    by_org = tidy(await db.ai_usage.aggregate(group('$org_id')).to_list(100000), 'org_id')[:10]
    names = {o['id']: o['name'] for o in await db.organizations.find({'id': {'$in': [r['org_id'] for r in by_org]}}, {'_id': 0, 'id': 1, 'name': 1}).to_list(20)}
    totals = {k: sum(r[k] for r in by_model) for k in ('requests', 'ok', 'failed', 'input_tokens', 'output_tokens', 'cost_micros_inr')}
    config = await platform_config.ai_config(AIConfig.from_env())
    return {'period': period, 'paused': not (await platform_config.get())['ai_enabled'], 'models': {'small': config.small_model, 'large': config.large_model},
            'totals': totals, 'by_model': by_model, 'by_feature': by_feature, 'top_businesses': [{**r, 'name': names.get(r['org_id'], '')} for r in by_org]}


@router.get('/health', response_model=HealthOut)
async def health(admin: dict = Depends(any_admin)):
    return await admin_health.checks()


# ======================= launch checklist, backups (super admin) =======================

@router.get('/launch', response_model=LaunchOut)
async def launch_checklist(admin: dict = Depends(super_only)):
    return await launch.checklist()


@router.get('/backups', response_model=BackupsOut)
async def backup_overview(admin: dict = Depends(super_only)):
    return await backups.overview()


async def _no_backup_running() -> None:
    since = (utcnow() - backups.STALE_RUN).isoformat()
    if await db.backup_runs.find_one({'kind': {'$in': ['backup', 'drill']}, 'status': 'running', 'started_at': {'$gte': since}}):
        raise HTTPException(409, 'A backup or restore test is already running. Try again in a few minutes.')


@router.post('/backups/run', response_model=BackupRun)
async def backup_now(body: ReasonIn, admin: dict = Depends(super_only)):
    if not backups.config_status()['configured']:
        raise HTTPException(400, 'Backups are not set up yet: ' + '; '.join(backups.config_status()['problems']) + '.')
    await _no_backup_running()
    result = await backups.run_backup(by=admin['email'])
    await admin_audit(admin, 'backup.run', target_type='backup', target_id=result['id'], reason=body.reason, detail=result['status'])
    return await _run_out(result['id'])


@router.post('/backups/drill', response_model=BackupRun)
async def backup_drill(body: ReasonIn, admin: dict = Depends(super_only)):
    if not backups.config_status()['configured']:
        raise HTTPException(400, 'Backups are not set up yet.')
    await _no_backup_running()
    result = await backups.run_drill(by=admin['email'])
    await admin_audit(admin, 'backup.drill', target_type='backup', target_id=result['id'], reason=body.reason, detail=result['status'])
    return await _run_out(result['id'])


async def _run_out(run_id: str) -> dict:
    row = await db.backup_runs.find_one({'_id': run_id}, {'expires_at': 0})
    row['id'] = row.pop('_id')
    return row


# ======================= settings, admins, audit (super admin) =======================

def _config_out(config: dict) -> dict:
    env = AIConfig.from_env()
    return {**{k: config[k] for k in ('announcement', 'signups_open', 'ai_enabled', 'ai_models', 'updated_by', 'updated_at')},
            'default_models': {'small': env.small_model, 'large': env.large_model},
            'plans': [{k: p[k] for k in ('key', 'name', 'price_inr', 'limits', 'included')} for p in catalog()['plans']]}


@router.get('/config', response_model=ConfigOut)
async def get_config(admin: dict = Depends(super_only)):
    return _config_out(await platform_config.get(fresh=True))


@router.put('/config', response_model=ConfigOut)
async def put_config(body: ConfigIn, admin: dict = Depends(super_only)):
    changes: dict = {}
    if body.announcement is not None:
        changes['announcement'] = {'active': body.announcement.active and bool(body.announcement.text.strip()), 'text': ' '.join(body.announcement.text.split()),
                                   'tone': body.announcement.tone}
    for key in ('signups_open', 'ai_enabled'):
        if getattr(body, key) is not None:
            changes[key] = getattr(body, key)
    current = (await platform_config.get(fresh=True))['ai_models']
    models = dict(current)
    for tier in ('small', 'large'):
        value = getattr(body, f'ai_model_{tier}')
        if value is not None:
            value = value.strip()
            if value and not platform_config.MODEL_PATTERN.match(value):
                raise HTTPException(422, f'"{value}" is not a Gemini model name (for example gemini-2.5-flash).')
            models[tier] = value or None
    if models != current:
        changes['ai_models'] = models
    if not changes:
        raise HTTPException(422, 'Nothing to change.')
    saved = await platform_config.save(changes, by=admin['email'], at=utcnow().isoformat())
    await admin_audit(admin, 'config.updated', target_type='config', reason=body.reason, detail=', '.join(sorted(changes)))
    return _config_out(saved)


@router.get('/admins', response_model=list[AdminRow])
async def list_admins(admin: dict = Depends(super_only)):
    rows = await db.platform_admins.find({}, {'_id': 0}).to_list(500)
    users = {u['id']: u for u in await db.users.find({'id': {'$in': [r['user_id'] for r in rows]}}, {'_id': 0, 'id': 1, 'name': 1, 'email': 1}).to_list(500)}
    return [{'user_id': r['user_id'], 'name': users.get(r['user_id'], {}).get('name', ''), 'email': users.get(r['user_id'], {}).get('email', ''), 'role': r['role'],
             'mfa_enabled': bool(r.get('mfa_enabled')), 'active': bool(r.get('active')), 'created_at': r.get('created_at', ''), 'last_sign_in_at': r.get('last_sign_in_at')}
            for r in rows]


async def _super_admins_left(excluding: str) -> int:
    return await db.platform_admins.count_documents({'role': 'super_admin', 'active': True, 'user_id': {'$ne': excluding}})


@router.post('/admins', response_model=MessageOut, status_code=201)
async def add_admin(body: AdminCreateIn, admin: dict = Depends(super_only)):
    user = await db.users.find_one({'email': body.email.lower()}, {'_id': 0, 'id': 1, 'email_verified': 1, 'disabled': 1})
    if not user or not user.get('email_verified') or user.get('disabled'):
        raise HTTPException(404, 'They need a verified, active MAXIMUMOS account first (sign up with that email, then verify it).')
    existing = await db.platform_admins.find_one({'user_id': user['id']})
    if existing and existing.get('active'):
        raise HTTPException(409, 'This person is already an admin.')
    await db.platform_admins.update_one({'user_id': user['id']}, {'$set': {'role': body.role, 'active': True, 'mfa_enabled': False, 'mfa_secret': None,
                                                                          'recovery_hashes': [], 'created_at': utcnow().isoformat(), 'created_by': admin['email']},
                                                                 '$inc': {'version': 1}}, upsert=True)
    await admin_audit(admin, 'admin.added', target_type='user', target_id=user['id'], reason=body.reason, detail=f'{mask_email(body.email)} as {body.role}')
    return MessageOut(message=f'Added as {ROLE_LABELS[body.role]}. They set up their authenticator the first time they sign in at /admin.')


@router.patch('/admins/{user_id}', response_model=MessageOut)
async def change_admin_role(user_id: str, body: AdminRoleIn, admin: dict = Depends(super_only)):
    row = await db.platform_admins.find_one({'user_id': user_id, 'active': True})
    if not row:
        raise HTTPException(404, 'Admin not found')
    if user_id == admin['user_id']:
        raise HTTPException(409, "You can't change your own role.")
    if row['role'] == 'super_admin' and body.role != 'super_admin' and not await _super_admins_left(user_id):
        raise HTTPException(409, 'Keep at least one super admin.')
    await db.platform_admins.update_one({'user_id': user_id}, {'$set': {'role': body.role}, '$inc': {'version': 1}})
    await admin_audit(admin, 'admin.role_changed', target_type='user', target_id=user_id, reason=body.reason, detail=f'{row["role"]} → {body.role}')
    return MessageOut(message=f'Role changed to {ROLE_LABELS[body.role]}. They need to sign in again.')


@router.post('/admins/{user_id}/reset-mfa', response_model=MessageOut)
async def reset_admin_mfa(user_id: str, body: ReasonIn, admin: dict = Depends(super_only)):
    if not await db.platform_admins.find_one({'user_id': user_id, 'active': True}):
        raise HTTPException(404, 'Admin not found')
    await db.platform_admins.update_one({'user_id': user_id}, {'$set': {'mfa_enabled': False, 'mfa_secret': None, 'mfa_pending_secret': None, 'recovery_hashes': []},
                                                               '$inc': {'version': 1}})
    await db.admin_sessions.delete_many({'user_id': user_id})
    await admin_audit(admin, 'admin.mfa_reset', target_type='user', target_id=user_id, reason=body.reason)
    return MessageOut(message='Authenticator reset. They set it up again at their next sign-in.')


@router.post('/admins/{user_id}/remove', response_model=MessageOut)
async def remove_admin(user_id: str, body: ReasonIn, admin: dict = Depends(super_only)):
    row = await db.platform_admins.find_one({'user_id': user_id, 'active': True})
    if not row:
        raise HTTPException(404, 'Admin not found')
    if user_id == admin['user_id']:
        raise HTTPException(409, "You can't remove yourself.")
    if row['role'] == 'super_admin' and not await _super_admins_left(user_id):
        raise HTTPException(409, 'Keep at least one super admin.')
    await db.platform_admins.update_one({'user_id': user_id}, {'$set': {'active': False}, '$inc': {'version': 1}})
    await db.admin_sessions.delete_many({'user_id': user_id})
    await admin_audit(admin, 'admin.removed', target_type='user', target_id=user_id, reason=body.reason)
    return MessageOut(message='Admin access removed. Their normal MAXIMUMOS account is unchanged.')


@router.get('/audit', response_model=list[AuditRow])
async def audit_log(action: str = Query('', max_length=60), org_id: str = Query('', max_length=60), admin_email: str = Query('', max_length=120),
                    admin: dict = Depends(super_only)):
    query: dict = {}
    if action:
        query['action'] = {'$regex': f'^{re.escape(action)}'}
    if org_id:
        query['org_id'] = org_id
    if admin_email:
        query['admin_email'] = admin_email.lower()
    return await db.admin_audit.find(query, {'_id': 0}).sort('at', -1).limit(300).to_list(300)

