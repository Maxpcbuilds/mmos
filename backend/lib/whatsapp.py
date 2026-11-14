"""WhatsApp payment reminders sent from each business's own WhatsApp number (Meta's WhatsApp Cloud API).

Connecting: Meta's Embedded Signup runs in the owner's browser and hands back a one-time code plus the ids
of their WhatsApp Business Account (WABA) and phone number. connect() swaps the code for a business token
(sealed at rest with secretbox), registers the number for the Cloud API (skipped when the owner keeps using
the WhatsApp Business app on it), subscribes MAXIMUMOS to the account's webhooks and submits our reminder
template for Meta's review. Sending waits until Meta approves the template.

Rules Meta enforces and we follow:
- Business-started messages must use an approved template. Ours is a UTILITY template whose wording is fixed;
  only the names, invoice number, amount and dates are filled in, and the button opens the invoice's pay page.
- Only people who agreed to WhatsApp messages from the business may get them (customers.whatsapp_ok). A reply
  of STOP turns that off for the customer (handle_webhook).
- Meta bills each business for its own messages on its own WhatsApp account. Plans cap how many automatic
  WhatsApp reminders a month we send (lib/plans.py, limits.whatsapp_per_month) so nobody gets a surprise bill.

Settings: META_APP_ID, META_APP_SECRET 🔒, WHATSAPP_SIGNUP_CONFIG_ID, WHATSAPP_WEBHOOK_VERIFY_TOKEN 🔒,
WHATSAPP_TOKEN_KEY 🔒 (falls back to JWT_SECRET), optional META_GRAPH_VERSION. See ops/RUNBOOK.md.
"""

import hashlib
import hmac
import logging
import os
import re
import secrets
from datetime import datetime, timedelta, timezone

import httpx

from lib import secretbox
from lib.automation_rules import IST
from lib.db import db
from lib.plans import limit_of

logger = logging.getLogger(__name__)

GRAPH = 'https://graph.facebook.com'
DEFAULT_VERSION = 'v23.0'
TIMEOUT = httpx.Timeout(15.0)
TEMPLATE_RECHECK = timedelta(minutes=10)
MAX_WEBHOOK_BYTES = 512 * 1024

TEMPLATE_NAME = 'mx_payment_reminder_v1'
TEMPLATE_LANGUAGE = 'en'
TEMPLATE_BODY = ('Hello {{1}}, this is a payment reminder from {{2}} for invoice {{3}}. Amount due: {{4}}. {{5}}\n\n'
                 'Tap the button below to see the invoice and pay by UPI or bank transfer.')
TEMPLATE_FOOTER = 'Reply STOP to stop these reminders'
TEMPLATE_BUTTON = 'View and pay'
TEMPLATE_EXAMPLE = ['Asha', 'Sharma Traders', 'INV/2026-27/0042', '₹11,800.00', 'It was due on 03/11/2026.']
STOP_WORDS = frozenset({'stop', 'stop reminders', 'unsubscribe', 'opt out', 'optout', 'stop all'})
# Graph error codes worth retrying: throttling, temporary outages, "something went wrong".
RETRY_CODES = frozenset({1, 2, 4, 17, 341, 80007, 130429, 131000, 131016, 131048, 131056, 133004})
TOKEN_INVALID_CODES = frozenset({190})


class WhatsAppError(Exception):
    def __init__(self, message: str, *, permanent: bool = True, code: int | None = None):
        super().__init__(message)
        self.permanent = permanent
        self.code = code


# ---------- Meta Graph API ----------

class GraphClient:
    """Calls Meta's Graph API. Every network or Meta error becomes a WhatsAppError."""

    name = 'meta'

    def __init__(self, env=os.environ):
        self.app_id = (env.get('META_APP_ID') or '').strip()
        self.app_secret = (env.get('META_APP_SECRET') or '').strip()
        self.config_id = (env.get('WHATSAPP_SIGNUP_CONFIG_ID') or '').strip()
        self.verify_token = (env.get('WHATSAPP_WEBHOOK_VERIFY_TOKEN') or '').strip()
        self.version = (env.get('META_GRAPH_VERSION') or DEFAULT_VERSION).strip()

    @property
    def configured(self) -> bool:
        return bool(self.app_id and self.app_secret and self.config_id and self.verify_token)

    async def _call(self, method: str, path: str, *, token: str | None = None, params: dict | None = None, json: dict | None = None) -> dict:
        headers = {'Authorization': f'Bearer {token}'} if token else {}
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT) as client:
                response = await client.request(method, f'{GRAPH}/{self.version}/{path}', params=params, json=json, headers=headers)
        except httpx.HTTPError as exc:
            raise WhatsAppError('Could not reach WhatsApp. Trying again later.', permanent=False) from exc
        try:
            body = response.json()
        except ValueError:
            body = {}
        if response.status_code >= 400 or 'error' in body:
            error = body.get('error') or {}
            code = error.get('code')
            detail = error.get('error_user_msg') or (error.get('error_data') or {}).get('details') or error.get('message') or f'WhatsApp error {response.status_code}'
            logger.warning('WhatsApp %s %s -> %s code=%s', method, path.split('/')[-1], response.status_code, code)
            raise WhatsAppError(str(detail)[:300], permanent=response.status_code < 500 and code not in RETRY_CODES, code=code)
        return body

    async def exchange_code(self, code: str) -> str:
        body = await self._call('GET', 'oauth/access_token', params={'client_id': self.app_id, 'client_secret': self.app_secret, 'code': code})
        if not body.get('access_token'):
            raise WhatsAppError('Meta did not return an access token. Please try connecting again.')
        return body['access_token']

    async def phone_number(self, token: str, phone_number_id: str) -> dict:
        return await self._call('GET', phone_number_id, token=token, params={'fields': 'display_phone_number,verified_name'})

    async def register(self, token: str, phone_number_id: str, pin: str) -> None:
        await self._call('POST', f'{phone_number_id}/register', token=token, json={'messaging_product': 'whatsapp', 'pin': pin})

    async def subscribe(self, token: str, waba_id: str) -> None:
        await self._call('POST', f'{waba_id}/subscribed_apps', token=token)

    async def unsubscribe(self, token: str, waba_id: str) -> None:
        await self._call('DELETE', f'{waba_id}/subscribed_apps', token=token)

    async def find_template(self, token: str, waba_id: str, name: str) -> dict | None:
        body = await self._call('GET', f'{waba_id}/message_templates', token=token, params={'name': name, 'fields': 'name,status,language,rejected_reason'})
        return next((t for t in body.get('data') or [] if t.get('name') == name and t.get('language') == TEMPLATE_LANGUAGE), None)

    async def create_template(self, token: str, waba_id: str, spec: dict) -> dict:
        return await self._call('POST', f'{waba_id}/message_templates', token=token, json=spec)

    async def send_template(self, token: str, phone_number_id: str, *, to: str, name: str, language: str, body: list[str], button: str) -> str:
        payload = {
            'messaging_product': 'whatsapp', 'recipient_type': 'individual', 'to': to, 'type': 'template',
            'template': {'name': name, 'language': {'code': language}, 'components': [
                {'type': 'body', 'parameters': [{'type': 'text', 'text': value} for value in body]},
                {'type': 'button', 'sub_type': 'url', 'index': '0', 'parameters': [{'type': 'text', 'text': button}]},
            ]},
        }
        result = await self._call('POST', f'{phone_number_id}/messages', token=token, json=payload)
        message_id = ((result.get('messages') or [{}])[0]).get('id')
        if not message_id:
            raise WhatsAppError('WhatsApp did not confirm the message. Trying again later.', permanent=False)
        return message_id

    def signature_valid(self, raw: bytes, header: str) -> bool:
        if not self.app_secret or not header.startswith('sha256='):
            return False
        expected = hmac.new(self.app_secret.encode(), raw, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, header.removeprefix('sha256='))


def client():
    """Looked up per call so configuration changes and test doubles apply without restarts."""
    return CLIENT_FACTORY()


CLIENT_FACTORY = GraphClient


def available() -> bool:
    return client().configured


def mode() -> str | None:
    gw = client()
    if not gw.configured:
        return None
    return 'simulated' if gw.name == 'simulated' else 'meta'


# ---------- the reminder template ----------

def template_spec(origin: str) -> dict:
    return {'name': TEMPLATE_NAME, 'language': TEMPLATE_LANGUAGE, 'category': 'UTILITY', 'components': [
        {'type': 'BODY', 'text': TEMPLATE_BODY, 'example': {'body_text': [TEMPLATE_EXAMPLE]}},
        {'type': 'FOOTER', 'text': TEMPLATE_FOOTER},
        {'type': 'BUTTONS', 'buttons': [{'type': 'URL', 'text': TEMPLATE_BUTTON, 'url': f'{origin}/pay/{{{{1}}}}', 'example': [f'{origin}/pay/example']}]},
    ]}


def _param(value: str, limit: int = 120) -> str:
    """Meta rejects parameters with newlines, tabs or long runs of spaces."""
    return re.sub(r'\s+', ' ', value or '').strip()[:limit] or '-'


def reminder_params(facts: dict) -> list[str]:
    days = facts['days_overdue']
    if days > 0:
        when = f'It was due on {facts["due_date"]} and is {facts["timing"]}.'
    elif days == 0:
        when = 'It is due today.'
    else:
        when = f'It is due on {facts["due_date"]}.'
    return [_param(facts['greeting_name'], 60), _param(facts['business']), _param(facts['number'], 40), _param(facts['balance'], 40), _param(when)]


def render_text(params: list[str]) -> str:
    """What the customer reads, for previews and the delivery log."""
    text = TEMPLATE_BODY
    for index, value in enumerate(params, start=1):
        text = text.replace('{{%d}}' % index, value)
    return f'{text}\n\n{TEMPLATE_FOOTER}\n[{TEMPLATE_BUTTON}]'


def phone_to(phone: str) -> str:
    digits = re.sub(r'\D', '', phone or '')
    return f'91{digits[-10:]}' if len(digits) >= 10 else ''


def masked(to: str) -> str:
    local = to[-10:]
    return f'+91 {local[:5]} {local[5:]}' if len(local) == 10 else to


# ---------- the connected account ----------

def _now() -> datetime:
    return datetime.now(timezone.utc)


def _template_state(raw: dict | None) -> dict:
    status = str((raw or {}).get('status') or 'PENDING').upper()
    mapped = {'APPROVED': 'approved', 'REJECTED': 'rejected', 'PAUSED': 'paused', 'DISABLED': 'disabled'}.get(status, 'pending')
    reason = (raw or {}).get('rejected_reason') or (raw or {}).get('reason')
    return {'status': mapped, 'reason': None if not reason or str(reason).upper() == 'NONE' else str(reason)[:200], 'checked_at': _now().isoformat()}


async def account(org_id: str) -> dict | None:
    return await db.whatsapp_accounts.find_one({'org_id': org_id}, {'_id': 0})


def usable(acct: dict | None) -> bool:
    return bool(acct and acct.get('status') == 'connected' and (acct.get('template') or {}).get('status') == 'approved')


async def ready(org_id: str) -> dict | None:
    acct = await account(org_id)
    return acct if usable(acct) else None


def _token(acct: dict) -> str:
    try:
        return secretbox.open_sealed(acct['token_sealed'], purpose=secretbox.WHATSAPP_PURPOSE)
    except secretbox.SecretUnreadable as exc:
        raise WhatsAppError('The saved WhatsApp connection can no longer be read. Connect WhatsApp again.') from exc


async def _ensure_template(gw, token: str, waba_id: str, origin: str) -> dict:
    existing = await gw.find_template(token, waba_id, TEMPLATE_NAME)
    if existing:
        return _template_state(existing)
    return _template_state(await gw.create_template(token, waba_id, template_spec(origin)))


async def connect(org_id: str, user_id: str, *, code: str, waba_id: str, phone_number_id: str, keeps_app: bool, origin: str) -> dict:
    gw = client()
    taken = await db.whatsapp_accounts.find_one({'phone_number_id': phone_number_id, 'org_id': {'$ne': org_id}}, {'_id': 1})
    if taken:
        raise WhatsAppError('This WhatsApp number is already connected to another business on MAXIMUMOS.')
    token = await gw.exchange_code(code)
    phone = await gw.phone_number(token, phone_number_id)  # also proves the token can use this number
    pin = None
    if not keeps_app:
        pin = f'{secrets.randbelow(10 ** 6):06d}'
        await gw.register(token, phone_number_id, pin)
    await gw.subscribe(token, waba_id)
    template = await _ensure_template(gw, token, waba_id, origin)
    now = _now().isoformat()
    doc = {
        'org_id': org_id, 'status': 'connected', 'waba_id': waba_id, 'phone_number_id': phone_number_id,
        'display_phone': str(phone.get('display_phone_number') or '')[:30], 'verified_name': str(phone.get('verified_name') or '')[:120],
        'keeps_app': keeps_app, 'token_sealed': secretbox.seal(token, purpose=secretbox.WHATSAPP_PURPOSE),
        'pin_sealed': secretbox.seal(pin, purpose=secretbox.WHATSAPP_PURPOSE) if pin else None,
        'template': template, 'template_origin': origin, 'connected_at': now, 'connected_by': user_id, 'error': None,
    }
    await db.whatsapp_accounts.replace_one({'org_id': org_id}, doc, upsert=True)
    return doc


async def refresh_template(acct: dict) -> dict:
    """Ask Meta how the template review is going, at most every 10 minutes (webhooks usually tell us first)."""
    template = acct.get('template') or {}
    if acct.get('status') != 'connected' or template.get('status') not in ('pending', None):
        return acct
    checked = template.get('checked_at')
    if checked and _now() - datetime.fromisoformat(checked) < TEMPLATE_RECHECK:
        return acct
    try:
        state = _template_state(await client().find_template(_token(acct), acct['waba_id'], TEMPLATE_NAME))
    except WhatsAppError:
        return acct
    await db.whatsapp_accounts.update_one({'org_id': acct['org_id']}, {'$set': {'template': state}})
    return {**acct, 'template': state}


async def disconnect(org_id: str) -> dict | None:
    acct = await account(org_id)
    if not acct:
        return None
    try:
        await client().unsubscribe(_token(acct), acct['waba_id'])
    except WhatsAppError:
        logger.info('WhatsApp unsubscribe failed for org %s; forgetting the connection anyway', org_id)
    await db.whatsapp_accounts.delete_one({'org_id': org_id})
    return acct


async def _needs_reconnect(org_id: str, reason: str) -> None:
    from lib import notify  # notify imports this module

    result = await db.whatsapp_accounts.update_one({'org_id': org_id, 'status': 'connected'}, {'$set': {'status': 'needs_reconnect', 'error': reason[:200]}})
    if result.modified_count:
        await notify.safe_notify_members(org_id, 'system', 'Connect WhatsApp again',
                                         'Meta stopped accepting the WhatsApp connection, so reminders go by email only until you reconnect.',
                                         '/app/automations', dedupe=f'wa_reconnect:{_now().date().isoformat()}')


# ---------- monthly allowance ----------

def month_key(now: datetime | None = None) -> str:
    return (now or _now()).astimezone(IST).strftime('%Y-%m')


def allowance(plan_key: str) -> int:
    return limit_of(plan_key, 'whatsapp_per_month') or 0


async def used_this_month(org_id: str, now: datetime | None = None) -> int:
    # Failed and skipped messages aren't charged by Meta, so they don't use the allowance.
    return await db.notifications.count_documents({'org_id': org_id, 'channel': 'whatsapp', 'month': month_key(now), 'status': {'$in': ['queued', 'sending', 'sent']}})


# ---------- sending (called by lib.notify.deliver_one) ----------

async def send(row: dict) -> str:
    acct = await account(row['org_id'])
    if not usable(acct):
        raise WhatsAppError('WhatsApp is not connected, or Meta has not approved the reminder message yet.')
    try:
        return await client().send_template(_token(acct), acct['phone_number_id'], to=row['to'], name=row['template'],
                                            language=row.get('language') or TEMPLATE_LANGUAGE, body=row['params'], button=row['button'])
    except WhatsAppError as exc:
        if exc.code in TOKEN_INVALID_CODES:
            await _needs_reconnect(row['org_id'], str(exc))
        raise


# ---------- webhooks ----------

async def _customer_by_phone(org_id: str, sender: str) -> dict | None:
    return await db.customers.find_one({'org_id': org_id, 'phone': sender[-10:]}, {'_id': 0, 'id': 1, 'name': 1, 'contact_person': 1, 'whatsapp_ok': 1})


async def _status_update(status: dict) -> bool:
    from lib import notify

    message_id = status.get('id')
    state = str(status.get('status') or '').lower()
    if not message_id or state not in ('sent', 'delivered', 'read', 'failed'):
        return False
    row = await db.notifications.find_one({'channel': 'whatsapp', 'provider_id': message_id}, {'_id': 0, 'id': 1, 'org_id': 1, 'to': 1, 'subject': 1, 'meta': 1, 'wa_status': 1, 'category': 1})
    if not row:
        return False
    at = _now().isoformat()
    if state != 'failed':
        order = ('sent', 'delivered', 'read')
        current = row.get('wa_status') if row.get('wa_status') in order else None
        if current is None or order.index(state) > order.index(current):  # webhooks can arrive out of order
            await db.notifications.update_one({'id': row['id'], 'status': 'sent'}, {'$set': {'wa_status': state, 'wa_status_at': at}})
        return True
    error = (status.get('errors') or [{}])[0]
    detail = (error.get('error_data') or {}).get('details') or error.get('message') or error.get('title') or 'WhatsApp could not deliver this message'
    await db.notifications.update_one({'id': row['id']}, {'$set': {'status': 'failed', 'wa_status': 'failed', 'wa_status_at': at, 'last_error': str(detail)[:300]}})
    invoice_id = (row.get('meta') or {}).get('invoice_id')
    if invoice_id:  # the reminder never reached the customer, so it leaves the invoice's reminder history
        await db.invoices.update_one({'id': invoice_id, 'org_id': row['org_id']}, {'$pull': {'reminders': {'id': row['id']}}})
    await notify.safe_notify_members(row['org_id'], 'system', 'WhatsApp reminder not delivered',
                                     f'{masked(row["to"])}: {detail}. The email reminder still goes out if the customer has an email address.'[:240],
                                     '/app/automations', dedupe=f'wa_failed:{row["id"]}')
    return True


async def _inbound(acct: dict, message: dict) -> bool:
    from lib import notify
    from lib.audit import audit

    sender = re.sub(r'\D', '', str(message.get('from') or ''))
    if len(sender) < 10:
        return False
    text = ((message.get('text') or {}).get('body') or (message.get('button') or {}).get('text') or '').strip()
    customer = await _customer_by_phone(acct['org_id'], sender)
    who = (customer or {}).get('name') or masked(sender)
    if re.sub(r'[^a-z ]', '', text.lower()).strip() in STOP_WORDS:
        now = _now().isoformat()
        changed = await db.customers.update_many({'org_id': acct['org_id'], 'phone': sender[-10:], 'whatsapp_ok': True},
                                                 {'$set': {'whatsapp_ok': False, 'whatsapp_opted_out_at': now, 'updated_at': now}})
        if changed.modified_count:
            await audit(acct['org_id'], 'whatsapp', 'customer.whatsapp_opt_out', f'{who} replied STOP')
            await notify.safe_notify_members(acct['org_id'], 'system', 'WhatsApp reminders stopped',
                                             f'{who} replied STOP, so they get no more WhatsApp reminders. Email reminders are not affected.',
                                             '/app/customers', dedupe=f'wa_stop:{message.get("id")}')
        return True
    if not acct.get('keeps_app') and text:
        # Numbers used only through MAXIMUMOS have no WhatsApp app to read replies in, so replies come here.
        await notify.safe_notify_members(acct['org_id'], 'system', f'WhatsApp reply from {who}'[:120], text[:240], '/app/customers',
                                         dedupe=f'wa_in:{message.get("id")}')
    return True


async def handle_webhook(payload: dict) -> dict:
    counts = {'statuses': 0, 'messages': 0, 'templates': 0}
    for entry in payload.get('entry') or []:
        for change in entry.get('changes') or []:
            value = change.get('value') or {}
            if change.get('field') == 'message_template_status_update':
                if value.get('message_template_name') == TEMPLATE_NAME:
                    state = _template_state({'status': value.get('event'), 'reason': value.get('reason')})
                    result = await db.whatsapp_accounts.update_many({'waba_id': str(entry.get('id'))}, {'$set': {'template': state}})
                    counts['templates'] += result.modified_count
                continue
            if change.get('field') != 'messages':
                continue
            for status in value.get('statuses') or []:
                counts['statuses'] += 1 if await _status_update(status) else 0
            phone_number_id = str((value.get('metadata') or {}).get('phone_number_id') or '')
            acct = await db.whatsapp_accounts.find_one({'phone_number_id': phone_number_id}, {'_id': 0}) if phone_number_id else None
            if acct:
                for message in value.get('messages') or []:
                    counts['messages'] += 1 if await _inbound(acct, message) else 0
    return counts
