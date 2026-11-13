"""In-app notifications (the bell), per-person notification preferences, and the public unsubscribe page.

Inbox rows are scoped to the signed-in user AND the current business. Unsubscribe works without signing
in: the link carries a random token tied to one (business, email, kind of email). Opening the link only
shows what it is for; the change happens when the person presses the button (so link scanners can't
unsubscribe anyone).
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from lib import automations as auto
from lib import notify
from lib.automation_rules import CUSTOMER_CATEGORIES, PREFERENCES, allowed_preferences, mask_email
from lib.audit import audit
from lib.db import db
from lib.security import get_current_user, rate_limit
from models.automations import NotificationInbox, NotificationOut, PreferenceOut, PreferencesIn, PreferencesOut, UnsubscribeIn, UnsubscribeInfo

router = APIRouter(prefix='/notifications', tags=['notifications'])
INBOX_SIZE = 30
EMAIL_CATEGORY_LABELS = {**CUSTOMER_CATEGORIES, 'weekly_summary': 'Weekly business summary emails'}


def _scope(user: dict) -> dict:
    return {'org_id': user['org_id'], 'user_id': user['id'], 'channel': 'in_app'}


@router.get('', response_model=NotificationInbox)
async def inbox(user: dict = Depends(get_current_user)):
    rows = await db.notifications.find(_scope(user), {'_id': 0}).sort('created_at', -1).limit(INBOX_SIZE).to_list(INBOX_SIZE)
    unread = await db.notifications.count_documents({**_scope(user), 'read': False})
    return NotificationInbox(unread=unread, items=[NotificationOut(**{k: row[k] for k in NotificationOut.model_fields}) for row in rows])


@router.post('/read-all', status_code=204)
async def read_all(user: dict = Depends(get_current_user)):
    await db.notifications.update_many({**_scope(user), 'read': False}, {'$set': {'read': True}})
    return Response(status_code=204)


@router.post('/{notification_id}/read', status_code=204)
async def read_one(notification_id: str, user: dict = Depends(get_current_user)):
    result = await db.notifications.update_one({**_scope(user), 'id': notification_id}, {'$set': {'read': True}})
    if not result.matched_count:
        raise HTTPException(404, 'Notification not found')
    return Response(status_code=204)


async def _preferences_out(user: dict) -> PreferencesOut:
    values = await notify.get_preferences(user['org_id'], user['id'], user['role'])
    weekly = (await auto.jobs_for(user['org_id'])).get('weekly_summary') or {}
    active = bool(weekly.get('enabled')) and auto.entitled(await auto.current_plan(user['org_id'], datetime.now(timezone.utc)), 'weekly_summary')
    return PreferencesOut(weekly_summary_active=active, items=[
        PreferenceOut(key=key, label=PREFERENCES[key][0], channel=PREFERENCES[key][1], enabled=enabled) for key, enabled in values.items()])


@router.get('/preferences', response_model=PreferencesOut)
async def get_preferences(user: dict = Depends(get_current_user)):
    return await _preferences_out(user)


@router.put('/preferences', response_model=PreferencesOut)
async def put_preferences(body: PreferencesIn, user: dict = Depends(get_current_user)):
    allowed = set(allowed_preferences(user['role']))
    if not set(body.values) <= allowed:
        raise HTTPException(403, 'Your role does not receive one of these notifications.')
    await notify.set_preferences(user['org_id'], user['id'], user['role'], body.values)
    return await _preferences_out(user)


async def _subscription(token: str) -> dict:
    row = await db.email_subscriptions.find_one({'token': token}, {'_id': 0}) if token else None
    if not row or row['category'] not in EMAIL_CATEGORY_LABELS:
        raise HTTPException(404, 'This unsubscribe link is not valid.')
    return row


async def _currently_unsubscribed(row: dict) -> bool:
    if row['category'] == 'weekly_summary' and row.get('user_id'):
        member = await db.memberships.find_one({'org_id': row['org_id'], 'user_id': row['user_id']}, {'_id': 0, 'role': 1})
        if member:
            return not (await notify.get_preferences(row['org_id'], row['user_id'], member['role'])).get('weekly_summary', False)
    return bool(row.get('unsubscribed'))


async def _info(row: dict) -> UnsubscribeInfo:
    org = await db.organizations.find_one({'id': row['org_id']}, {'_id': 0, 'name': 1}) or {'name': 'this business'}
    return UnsubscribeInfo(business=org['name'], email_masked=mask_email(row['email']),
                           category_label=EMAIL_CATEGORY_LABELS[row['category']], unsubscribed=await _currently_unsubscribed(row))


@router.get('/unsubscribe', response_model=UnsubscribeInfo)
async def unsubscribe_info(token: str = Query(min_length=16, max_length=64)):
    return await _info(await _subscription(token))


@router.post('/unsubscribe', response_model=UnsubscribeInfo)
async def unsubscribe(body: UnsubscribeIn):
    await rate_limit(f'unsubscribe:{body.token}', 20, 60)
    row = await _subscription(body.token)
    now = datetime.now(timezone.utc).isoformat()
    await db.email_subscriptions.update_one({'token': body.token}, {'$set': {'unsubscribed': body.unsubscribe, 'updated_at': now}})
    if row['category'] == 'weekly_summary' and row.get('user_id'):
        member = await db.memberships.find_one({'org_id': row['org_id'], 'user_id': row['user_id']}, {'_id': 0, 'role': 1})
        if member:
            await notify.set_preferences(row['org_id'], row['user_id'], member['role'], {'weekly_summary': not body.unsubscribe})
    await audit(row['org_id'], None, 'email.unsubscribed' if body.unsubscribe else 'email.resubscribed', f'{mask_email(row["email"])} · {row["category"]}')
    return await _info({**row, 'unsubscribed': body.unsubscribe})
