"""Membership IDs are selectors only; authorization always uses the session identity."""
import secrets
import uuid
from datetime import timedelta
from html import escape
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from pymongo.errors import DuplicateKeyError
from lib import entitlements
from lib.audit import audit
from lib.billing import history_entry, trial_document, trial_label
from lib.db import db, transaction
from lib.plans import limit_of, plan as plan_info
from lib.email import send_email, EMAIL_FROM_NAME
from lib.http_security import public_origin
from lib.security import get_current_user, digest, now, rate_limit, set_session_cookie
from lib.tenancy import manage_business
from models.auth import MeOut, MessageOut, TokenIn
from models.membership import OrgCreate, OrgChoice, SwitchIn, MemberOut, RoleIn, InviteIn, InviteOut, InviteCreated
from routers.auth import me_out, _email_html

router = APIRouter(tags=['memberships'])


@router.get('/organizations', response_model=list[OrgChoice])
async def organizations(user=Depends(get_current_user)):
    result = []
    async for member in db.memberships.find({'user_id': user['id']}):
        org = await db.organizations.find_one({'id': member['org_id']})
        if org:
            result.append(OrgChoice(id=member['id'], organization_id=org['id'], name=org['name'], role=member['role'], active=org['id'] == user['org_id']))
    return result


@router.post('/organizations', response_model=MeOut, status_code=201)
async def create_org(body: OrgCreate, response: Response, user=Depends(get_current_user)):
    if not user.get('email_verified'):
        raise HTTPException(403, 'Verify your email before creating another business.')
    await rate_limit(f'create-org:{user["id"]}', 10, 3600)
    org_id = str(uuid.uuid4())
    org = {**body.model_dump(), 'id': org_id, 'owner_user_id': user['id'], 'created_at': now().isoformat(), 'currency': 'INR', 'timezone': 'Asia/Kolkata', 'plan': 'free'}
    context = {**user, 'org_id': org_id, 'role': 'owner'}
    subscription = {'id': str(uuid.uuid4()), 'org_id': org_id, 'plan': 'free', 'status': 'active', 'currency': 'INR', 'gateway': None, 'current_period_end': None, 'cancel_at_period_end': False}
    if not await db.subscriptions.find_one({'trial.started_by': user['id']}, {'_id': 1}):  # one free trial per person
        started = now()
        trial = trial_document(user['id'], started)
        subscription.update({'status': 'trialing', 'trial': trial, 'history': [history_entry('trial.started', trial_label(trial), at=started)]})
    # otherwise the new business starts on Free until its owner chooses a plan

    async def create(session):
        await db.organizations.insert_one(dict(org), session=session)
        await db.memberships.insert_one({'id': str(uuid.uuid4()), 'org_id': org_id, 'user_id': user['id'], 'role': 'owner', 'created_at': now().isoformat()}, session=session)
        await db.subscriptions.insert_one(subscription, session=session)
        await db.sessions.update_one({'token_hash': user['_session_hash']}, {'$set': {'org_id': org_id}}, session=session)
        await audit(org_id, user['id'], 'organization.created', org['name'], session=session)
    await transaction(create)
    return await me_out(context)


@router.post('/organizations/switch', response_model=MeOut)
async def switch_org(body: SwitchIn, user=Depends(get_current_user)):
    async def switch(session):
        member = await db.memberships.find_one({'id': body.membership_id, 'user_id': user['id']}, session=session)
        if not member:
            raise HTTPException(404, 'Business membership not found.')
        await db.sessions.update_one({'token_hash': user['_session_hash']}, {'$set': {'org_id': member['org_id']}}, session=session)
        await audit(member['org_id'], user['id'], 'organization.switched', session=session)
        return {**user, 'org_id': member['org_id'], 'role': member['role']}
    return await me_out(await transaction(switch))


@router.get('/organization/members', response_model=list[MemberOut])
async def members(user=Depends(manage_business)):
    result = []
    async for member in db.memberships.find({'org_id': user['org_id']}):
        account = await db.users.find_one({'id': member['user_id']}, {'name': 1, 'email': 1})
        if account:
            result.append(MemberOut(id=member['id'], user_id=member['user_id'], role=member['role'], name=account['name'], email=account['email']))
    return result


def role_allowed(actor, target_role, new_role=None):
    if target_role == 'owner' or (actor['role'] != 'owner' and (target_role == 'admin' or new_role == 'admin')):
        raise HTTPException(403, 'Only the owner manages admins. Owner access cannot be changed here.')


async def member_write(member_id, user, role=None):
    async def write(session):
        target = await db.memberships.find_one({'id': member_id, 'org_id': user['org_id']}, session=session)
        if not target:
            raise HTTPException(404, 'Team member not found.')
        role_allowed(user, target['role'], role)
        if role:
            await db.memberships.update_one({'id': member_id, 'org_id': user['org_id']}, {'$set': {'role': role}}, session=session)
        else:
            await db.memberships.delete_one({'id': member_id, 'org_id': user['org_id']}, session=session)
        # Revoke existing sessions in THIS organization only. Other memberships remain usable.
        await db.sessions.delete_many({'user_id': target['user_id'], 'org_id': user['org_id']}, session=session)
        await audit(user['org_id'], user['id'], 'membership.role_changed' if role else 'membership.removed', f'{target["user_id"]}: {role or "removed"}', session=session)
    await transaction(write)


@router.patch('/organization/members/{member_id}', response_model=MessageOut)
async def change_role(member_id: str, body: RoleIn, user=Depends(manage_business)):
    await member_write(member_id, user, body.role)
    return MessageOut(message='Role updated. The member must sign in again.')


@router.delete('/organization/members/{member_id}', response_model=MessageOut)
async def remove_member(member_id: str, user=Depends(manage_business)):
    await member_write(member_id, user)
    return MessageOut(message='Business access removed.')


def invite_out(row):
    return InviteOut(id=row['id'], email=row['email'], role=row['role'], expires_at=row['expires_at'].isoformat(), delivery=row.get('delivery', 'pending'))


@router.get('/organization/invitations', response_model=list[InviteOut])
async def invitations(user=Depends(manage_business)):
    rows = await db.invitations.find({'org_id': user['org_id'], 'status': 'pending', 'expires_at': {'$gt': now()}}).to_list(200)
    return [invite_out(row) for row in rows]


@router.post('/organization/invitations', response_model=InviteCreated, status_code=201)
async def invite(body: InviteIn, background: BackgroundTasks, user=Depends(manage_business)):
    if not user['email_verified']:
        raise HTTPException(403, 'Verify your email before inviting team members.')
    role_allowed(user, body.role)
    await rate_limit(f'invite:{user["id"]}', 20, 3600)
    email = body.email.lower()
    existing = await db.users.find_one({'email': email})
    if existing and await db.memberships.find_one({'org_id': user['org_id'], 'user_id': existing['id']}):
        raise HTTPException(409, 'This person already belongs to your business.')
    # Re-inviting the same email replaces its pending invitation, so it doesn't take a new seat.
    replacing = await db.invitations.find_one({'org_id': user['org_id'], 'email': email, 'status': 'pending', 'expires_at': {'$gt': now()}}, {'_id': 1})
    await entitlements.ensure_room(user['org_id'], 'users', adding=0 if replacing else 1)
    token = secrets.token_urlsafe(32)
    row = {'id': str(uuid.uuid4()), 'org_id': user['org_id'], 'email': email, 'role': body.role, 'token_hash': digest(token), 'inviter_id': user['id'], 'status': 'pending', 'expires_at': now() + timedelta(days=3), 'delivery': 'pending'}
    link = f'{public_origin()}/join?token={token}'
    async def create(session):
        await db.invitations.update_many({'org_id': user['org_id'], 'email': email, 'status': 'pending'}, {'$set': {'status': 'revoked'}}, session=session)
        await db.invitations.insert_one(dict(row), session=session)
        await audit(user['org_id'], user['id'], 'invitation.created', f'{email} · {body.role}', session=session)
    await transaction(create)
    async def deliver():
        saved = await db.invitations.find_one({'id': row['id'], 'status': 'pending'})
        if not saved:
            return
        html = _email_html('there', f'You have been invited to a business workspace on {escape(EMAIL_FROM_NAME)} as {escape(saved["role"])}. Sign in with your invited email to review and accept.', 'Review invitation', link, 'This invitation expires in 3 days. Ignore it if you were not expecting it.')
        try:
            await send_email(to=saved['email'], subject=f'Your {EMAIL_FROM_NAME} business invitation', html=html)
            delivery = 'accepted'
        except HTTPException:
            delivery = 'failed'
        await db.invitations.update_one({'id': row['id']}, {'$set': {'delivery': delivery}})
    background.add_task(deliver)
    return InviteCreated(**invite_out(row).model_dump(), invitation_url=link)


@router.delete('/organization/invitations/{invitation_id}', response_model=MessageOut)
async def revoke(invitation_id: str, user=Depends(manage_business)):
    async def cancel(session):
        row = await db.invitations.find_one({'id': invitation_id, 'org_id': user['org_id'], 'status': 'pending'}, session=session)
        if not row:
            raise HTTPException(404, 'Invitation not found.')
        role_allowed(user, row['role'])
        await db.invitations.update_one({'id': row['id'], 'org_id': user['org_id']}, {'$set': {'status': 'revoked'}}, session=session)
        await audit(user['org_id'], user['id'], 'invitation.revoked', row['email'], session=session)
    await transaction(cancel)
    return MessageOut(message='Invitation revoked.')


@router.post('/invitations/accept', response_model=MeOut)
async def accept(body: TokenIn, user=Depends(get_current_user)):
    if not user['email_verified']:
        raise HTTPException(403, 'Verify your email before joining a business.')
    async def join(session):
        row = await db.invitations.find_one_and_update({'token_hash': digest(body.token), 'email': user['email'], 'status': 'pending', 'expires_at': {'$gt': now()}}, {'$set': {'status': 'accepted'}}, session=session)
        if not row:
            raise HTTPException(400, 'Invitation is invalid, expired, or belongs to another email.')
        inviter = await db.memberships.find_one({'org_id': row['org_id'], 'user_id': row['inviter_id'], 'role': {'$in': ['owner', 'admin']}}, session=session)
        if not inviter or (row['role'] == 'admin' and inviter['role'] != 'owner'):
            raise HTTPException(400, 'The inviter no longer has permission. Request a new invitation.')
        plan_key = await entitlements.current_plan(row['org_id'], session=session)
        seats = limit_of(plan_key, 'users')
        if seats is not None and await db.memberships.count_documents({'org_id': row['org_id']}, session=session) >= seats:
            raise HTTPException(402, f"This business's {plan_info(plan_key)['name']} plan has no free team seats right now. Ask the owner to upgrade, then open the invitation again.")
        await db.memberships.insert_one({'id': str(uuid.uuid4()), 'user_id': user['id'], 'org_id': row['org_id'], 'role': row['role'], 'created_at': now().isoformat()}, session=session)
        await db.sessions.update_one({'token_hash': user['_session_hash']}, {'$set': {'org_id': row['org_id']}}, session=session)
        await audit(row['org_id'], user['id'], 'invitation.accepted', session=session)
        return {**user, 'org_id': row['org_id'], 'role': row['role']}
    context = None
    try:
        context = await transaction(join)
    except DuplicateKeyError:
        raise HTTPException(409, 'You already belong to this business.')
    if context is None:
        raise HTTPException(500, 'Unable to activate this business membership.')
    return await me_out(context)