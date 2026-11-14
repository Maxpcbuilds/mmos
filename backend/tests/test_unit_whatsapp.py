"""WhatsApp reminders from the business's own number (lib/whatsapp.py): connecting, consent, the monthly
allowance, delivery through the outbox, delivery receipts, STOP replies and template reviews. Meta is faked."""

import hashlib
import hmac
import json
import os
from datetime import datetime, timedelta, timezone

import pytest

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:1')
os.environ.setdefault('DB_NAME', 'unit')
os.environ.setdefault('JWT_SECRET', 'unit-test-secret-value')
os.environ.setdefault('EMERGENT_EMAIL_KEY', 'unit-test')
os.environ.setdefault('EMAIL_FROM_NAME', 'MAXIMUMOS')
os.environ.setdefault('PUBLIC_APP_URL', 'https://app.maximumos.in')

from mongomock_motor import AsyncMongoMockClient  # noqa: E402

from lib import audit, automations, notify, payments, secretbox, security, whatsapp  # noqa: E402
from lib.receivables import today_ist  # noqa: E402

NOW = datetime.now(timezone.utc)
ORIGIN = 'https://app.maximumos.in'


class FakeMeta:
    name = 'simulated'
    configured = True
    app_id, config_id, verify_token, version, app_secret = 'app-1', 'cfg-1', 'verify-me', 'v23.0', 'app-secret'
    signature_valid = whatsapp.GraphClient.signature_valid

    def __init__(self):
        self.calls, self.sent, self.fail = [], [], None

    async def exchange_code(self, code):
        self.calls.append(('exchange', code))
        return 'EAAG-business-token'

    async def phone_number(self, token, phone_number_id):
        return {'display_phone_number': '+91 98450 12345', 'verified_name': 'Kaveri Organics'}

    async def register(self, token, phone_number_id, pin):
        self.calls.append(('register', phone_number_id, len(pin)))

    async def subscribe(self, token, waba_id):
        self.calls.append(('subscribe', waba_id))

    async def unsubscribe(self, token, waba_id):
        self.calls.append(('unsubscribe', waba_id))

    async def find_template(self, token, waba_id, name):
        return None

    async def create_template(self, token, waba_id, spec):
        self.calls.append(('template', spec['name'], spec['category'], spec['components'][2]['buttons'][0]['url']))
        return {'id': 't1', 'status': 'PENDING'}

    async def send_template(self, token, phone_number_id, *, to, name, language, body, button):
        if self.fail:
            raise self.fail
        self.sent.append({'token': token, 'to': to, 'name': name, 'body': body, 'button': button})
        return f'wamid.{len(self.sent)}'


@pytest.fixture
async def mdb(monkeypatch):
    fake = AsyncMongoMockClient(tz_aware=True)['unit_whatsapp']
    for module in (whatsapp, notify, automations, audit, payments, security):
        monkeypatch.setattr(module, 'db', fake)
    meta = FakeMeta()
    monkeypatch.setattr(whatsapp, 'CLIENT_FACTORY', lambda: meta)

    async def starter(org_id, now=None):
        return 'starter'

    monkeypatch.setattr(automations, 'current_plan', starter)

    async def no_email(**kwargs):
        return 'email-id'

    monkeypatch.setattr(notify, 'send_email', no_email)
    fake.meta = meta
    due = (today_ist() - timedelta(days=7)).isoformat()
    await fake.organizations.insert_one({'id': 'o1', 'name': 'Kaveri Organics', 'suspension': None})
    await fake.customers.insert_many([
        {'id': 'c1', 'org_id': 'o1', 'name': 'Asha Traders', 'contact_person': 'Asha Kumar', 'email': 'asha@traders.in', 'phone': '9845012345', 'whatsapp_ok': True},
        {'id': 'c2', 'org_id': 'o1', 'name': 'Ravi Stores', 'contact_person': 'Ravi', 'email': 'ravi@stores.in', 'phone': '9845099999', 'whatsapp_ok': False},
    ])
    for number, customer in (('INV-1', 'c1'), ('INV-2', 'c2')):
        await fake.invoices.insert_one({'id': number, 'org_id': 'o1', 'number': number, 'customer_id': customer, 'customer_name': customer, 'issue_date': due,
                                        'due_date': due, 'status': 'sent', 'total_paise': 1180000, 'paid_paise': 0, 'reminders': []})
    await fake.automation_jobs.insert_one({'org_id': 'o1', 'key': 'payment_reminders', 'enabled': True,
                                           'settings': {'contact_email': 'owner@kaveri.in', 'email': True, 'whatsapp': True}})
    return fake


async def _connect(mdb, approve=True, keeps_app=False):
    acct = await whatsapp.connect('o1', 'u1', code='one-time-code', waba_id='waba-1', phone_number_id='pn-1', keeps_app=keeps_app, origin=ORIGIN)
    if approve:
        await mdb.whatsapp_accounts.update_one({'org_id': 'o1'}, {'$set': {'template.status': 'approved'}})
    return acct


def _rows(rows):
    return {r['number']: r for r in rows}


def test_template_wording_and_params_follow_meta_rules():
    spec = whatsapp.template_spec(ORIGIN)
    body = spec['components'][0]['text']
    assert spec['category'] == 'UTILITY' and not body.startswith('{{') and not body.rstrip().endswith('}}')
    assert spec['components'][2]['buttons'][0]['url'] == f'{ORIGIN}/pay/{{{{1}}}}'
    facts = {'greeting_name': 'Asha\nK', 'business': 'Kaveri   Organics\t', 'number': 'INV-1', 'balance': '₹11,800.00',
             'due_date': '05/11/2026', 'days_overdue': 7, 'timing': '7 days overdue'}
    params = whatsapp.reminder_params(facts)
    assert params == ['Asha K', 'Kaveri Organics', 'INV-1', '₹11,800.00', 'It was due on 05/11/2026 and is 7 days overdue.']
    assert all('\n' not in p and '    ' not in p for p in params)
    text = whatsapp.render_text(params)
    assert 'Hello Asha K, this is a payment reminder from Kaveri Organics for invoice INV-1' in text and text.endswith('[View and pay]')
    assert whatsapp.phone_to('98450 12345') == '919845012345' and whatsapp.masked('919845012345') == '+91 98450 12345'


def test_webhook_signature_uses_the_app_secret():
    gw = whatsapp.GraphClient({'META_APP_SECRET': 'shh', 'META_APP_ID': 'a', 'WHATSAPP_SIGNUP_CONFIG_ID': 'c', 'WHATSAPP_WEBHOOK_VERIFY_TOKEN': 'v'})
    raw = b'{"entry": []}'
    good = 'sha256=' + hmac.new(b'shh', raw, hashlib.sha256).hexdigest()
    assert gw.configured and gw.signature_valid(raw, good)
    assert not gw.signature_valid(raw + b' ', good) and not gw.signature_valid(raw, 'sha256=00') and not gw.signature_valid(raw, '')
    assert not whatsapp.GraphClient({}).configured


async def test_connect_seals_the_token_and_submits_the_template(mdb):
    await _connect(mdb, approve=False)
    row = await mdb.whatsapp_accounts.find_one({'org_id': 'o1'}, {'_id': 0})
    assert row['status'] == 'connected' and row['template']['status'] == 'pending' and row['display_phone'] == '+91 98450 12345'
    assert 'EAAG' not in row['token_sealed'] and secretbox.open_sealed(row['token_sealed'], purpose=secretbox.WHATSAPP_PURPOSE) == 'EAAG-business-token'
    with pytest.raises(secretbox.SecretUnreadable):
        secretbox.open_sealed(row['token_sealed'], purpose=secretbox.USER_PURPOSE)
    kinds = [c[0] for c in mdb.meta.calls]
    assert kinds == ['exchange', 'register', 'subscribe', 'template'] and mdb.meta.calls[1][2] == 6
    assert mdb.meta.calls[3][1:] == (whatsapp.TEMPLATE_NAME, 'UTILITY', f'{ORIGIN}/pay/{{{{1}}}}')
    # Disconnecting stops Meta's webhooks; reconnecting while keeping the WhatsApp Business app must not re-register the number.
    mdb.meta.calls.clear()
    await whatsapp.disconnect('o1')
    assert mdb.meta.calls == [('unsubscribe', 'waba-1')] and not await whatsapp.account('o1')
    await _connect(mdb, approve=False, keeps_app=True)
    assert 'register' not in [c[0] for c in mdb.meta.calls] and (await whatsapp.account('o1'))['pin_sealed'] is None


async def test_reminders_wait_for_meta_approval_and_customer_consent(mdb):
    await _connect(mdb, approve=False)
    rows = _rows(await automations.plan_payment_reminders('o1', today_ist(), now=NOW))
    assert rows['INV-1']['email_send'] and not rows['INV-1']['whatsapp_send']
    assert rows['INV-1']['whatsapp_reason'] == 'Meta is still reviewing your WhatsApp reminder message'
    await mdb.whatsapp_accounts.update_one({'org_id': 'o1'}, {'$set': {'template.status': 'approved'}})
    rows = _rows(await automations.plan_payment_reminders('o1', today_ist(), now=NOW))
    assert rows['INV-1']['whatsapp_send'] and rows['INV-1']['whatsapp_label'] == '+91 98450 12345'
    assert not rows['INV-2']['whatsapp_send'] and rows['INV-2']['whatsapp_reason'] == "Customer hasn't agreed to WhatsApp messages"
    assert rows['INV-2']['will_send'] and rows['INV-2']['email_send']  # email still goes to the customer who didn't agree
    # WhatsApp only: the customer without consent gets nothing, and says why.
    await mdb.automation_jobs.update_one({'org_id': 'o1'}, {'$set': {'settings.email': False}})
    rows = _rows(await automations.plan_payment_reminders('o1', today_ist(), now=NOW))
    assert not rows['INV-2']['will_send'] and rows['INV-2']['reason'] == "Customer hasn't agreed to WhatsApp messages"


async def test_monthly_allowance_stops_whatsapp_but_not_email(mdb):
    await _connect(mdb)
    month = whatsapp.month_key(NOW)
    await mdb.notifications.insert_many([{'id': f'n{i}', 'org_id': 'o1', 'channel': 'whatsapp', 'month': month, 'status': 'sent'} for i in range(100)])
    await mdb.notifications.insert_one({'id': 'old', 'org_id': 'o1', 'channel': 'whatsapp', 'month': month, 'status': 'failed'})  # not billed: doesn't count
    assert await whatsapp.used_this_month('o1', NOW) == 100
    row = _rows(await automations.plan_payment_reminders('o1', today_ist(), now=NOW))['INV-1']
    assert row['email_send'] and not row['whatsapp_send'] and row['whatsapp_reason'] == "This month's 100 WhatsApp reminders are used up"


async def test_daily_run_sends_on_whatsapp_and_tracks_receipts(mdb):
    await _connect(mdb)
    org = {'id': 'o1', 'name': 'Kaveri Organics'}
    job = await mdb.automation_jobs.find_one({'org_id': 'o1'}, {'_id': 0})
    result = await automations._send_payment_reminders(org, job, today_ist(), NOW)
    assert result['queued'] == 2 and result['whatsapp_queued'] == 1
    again = await automations._send_payment_reminders(org, job, today_ist(), NOW)
    assert again['whatsapp_queued'] == 0  # one WhatsApp per invoice per stage, however often the run repeats
    counts = await notify.deliver_due(NOW + timedelta(seconds=1))
    assert counts == {'sent': 3}
    sent = mdb.meta.sent[0]
    invoice = await mdb.invoices.find_one({'id': 'INV-1'}, {'_id': 0})
    assert sent['to'] == '919845012345' and sent['token'] == 'EAAG-business-token' and sent['button'] == invoice['pay_token']
    assert sent['body'][1] == 'Kaveri Organics' and sent['body'][2] == 'INV-1'
    assert sorted(r['channel'] for r in invoice['reminders']) == ['email', 'whatsapp']
    message = await mdb.notifications.find_one({'channel': 'whatsapp'}, {'_id': 0})
    assert message['status'] == 'sent' and message['provider_id'] == 'wamid.1'

    def receipt(state, **extra):
        return {'entry': [{'id': 'waba-1', 'changes': [{'field': 'messages', 'value': {
            'metadata': {'phone_number_id': 'pn-1'}, 'statuses': [{'id': 'wamid.1', 'status': state, **extra}]}}]}]}

    await whatsapp.handle_webhook(receipt('read'))
    await whatsapp.handle_webhook(receipt('delivered'))  # late, out-of-order receipt doesn't go backwards
    assert (await mdb.notifications.find_one({'id': message['id']}))['wa_status'] == 'read'
    await whatsapp.handle_webhook(receipt('failed', errors=[{'code': 131026, 'title': 'Message undeliverable'}]))
    failed = await mdb.notifications.find_one({'id': message['id']}, {'_id': 0})
    assert failed['status'] == 'failed' and failed['last_error'] == 'Message undeliverable'
    channels = [r['channel'] for r in (await mdb.invoices.find_one({'id': 'INV-1'}))['reminders']]
    assert channels == ['email']  # the WhatsApp that never arrived leaves the invoice's reminder history


async def test_meta_errors_retry_or_fail_and_consent_is_rechecked(mdb):
    await _connect(mdb)
    await notify.enqueue_whatsapp('o1', kind='payment_reminder', category='payment_reminders', automation='payment_reminders', to='919845012345',
                                  summary='Payment reminder · INV-1', params=['a', 'b', 'c', 'd', 'e'], button='tok', dedupe_key='wa:x',
                                  meta={'invoice_id': 'INV-1', 'customer_id': 'c1'}, now=NOW)
    mdb.meta.fail = whatsapp.WhatsAppError('Rate limit hit', permanent=False, code=130429)
    assert await notify.deliver_due(NOW) == {'retry': 1}
    mdb.meta.fail = None
    await mdb.customers.update_one({'id': 'c1'}, {'$set': {'whatsapp_ok': False}})
    assert await notify.deliver_due(NOW + timedelta(minutes=6)) == {'skipped': 1}
    row = await mdb.notifications.find_one({'dedupe_key': 'wa:x'})
    assert row['last_error'] == 'Customer no longer agrees to WhatsApp messages' and mdb.meta.sent == []


async def test_stop_reply_turns_off_whatsapp_for_that_customer(mdb):
    await _connect(mdb)
    inbound = {'entry': [{'id': 'waba-1', 'changes': [{'field': 'messages', 'value': {
        'metadata': {'phone_number_id': 'pn-1'}, 'messages': [{'from': '919845012345', 'id': 'wamid.in1', 'type': 'text', 'text': {'body': ' Stop. '}}]}}]}]}
    assert (await whatsapp.handle_webhook(inbound))['messages'] == 1
    customer = await mdb.customers.find_one({'id': 'c1'})
    assert customer['whatsapp_ok'] is False and customer['whatsapp_opted_out_at']
    assert await mdb.audit_logs.find_one({'action': 'customer.whatsapp_opt_out'})
    row = _rows(await automations.plan_payment_reminders('o1', today_ist(), now=NOW))['INV-1']
    assert row['whatsapp_reason'].startswith('Replied STOP on') and row['email_send']


async def test_template_review_webhook_and_body_is_json(mdb):
    await _connect(mdb, approve=False)
    review = {'entry': [{'id': 'waba-1', 'changes': [{'field': 'message_template_status_update', 'value': {
        'event': 'REJECTED', 'message_template_name': whatsapp.TEMPLATE_NAME, 'reason': 'INCORRECT_CATEGORY'}}]}]}
    assert (await whatsapp.handle_webhook(json.loads(json.dumps(review))))['templates'] == 1
    template = (await mdb.whatsapp_accounts.find_one({'org_id': 'o1'}))['template']
    assert template['status'] == 'rejected' and template['reason'] == 'INCORRECT_CATEGORY'
    assert not await whatsapp.ready('o1')
