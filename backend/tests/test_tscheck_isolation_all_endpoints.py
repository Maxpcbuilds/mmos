"""Criterion (Phase 10, blueprint §9.2.3): on EVERY endpoint that takes a record id, another business gets 404
— for reads, changes and deletes — and none of the other business's records show up in any list.
Runs against the deployed preview."""

import re
import uuid
from datetime import date, datetime, timedelta, timezone

from .helpers import get_mongo_db_sync, https_client, register_account
from .isolation_routes import ID_ROUTES

LISTS = ['/customers', '/finance/invoices', '/finance/expenses', '/finance/summary', '/finance/reminders', '/finance/payment-claims', '/notifications',
         '/organization/members', '/organization/invitations', '/support/tickets', '/billing/bills', '/assistant/context', '/auth/activity',
         '/analytics/summary', '/automations', '/payments/settings', '/organization']


def _days(n: int) -> str:
    return (date.today() + timedelta(days=n)).isoformat()


def test_every_id_endpoint_is_closed_to_other_businesses():
    db = get_mongo_db_sync()
    mark = f'IsoMark{uuid.uuid4().hex[:8]}'
    with https_client() as a, https_client() as b, https_client() as anon:
        _, _, ra = register_account(a, 'iso-a')
        _, _, rb = register_account(b, 'iso-b')
        org_a, org_b = ra.json()['organization']['id'], rb.json()['organization']['id']
        until = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()
        for org in (org_a, org_b):  # full plan for both, so plan locks never hide the isolation result
            db.subscriptions.update_one({'org_id': org}, {'$set': {'comp': {'plan': 'business', 'until': until, 'by': 'tscheck', 'reason': 'tscheck'}}})

        body = {'name': f'{mark} Client', 'contact_person': 'Asha Iyer', 'phone': '9123456780', 'email': 'asha@iso-client.in', 'state_code': '29', 'segment': 'retainer'}
        customer = a.post('/customers', json=body).json()
        invoice_body = {'customer_id': customer['id'], 'issue_date': _days(-20), 'due_date': _days(-5),
                        'lines': [{'description': f'{mark} work', 'sac': '998361', 'qty': 1, 'rate_paise': 500_000, 'gst_rate': 18}]}
        sent = a.post('/finance/invoices', json=invoice_body).json()
        assert a.patch(f'/finance/invoices/{sent["id"]}/status', json={'status': 'sent'}).status_code == 200
        sent = next(i for i in a.get('/finance/invoices').json() if i['id'] == sent['id'])
        draft = a.post('/finance/invoices', json=invoice_body).json()
        expense = a.post('/finance/expenses', json={'date': _days(-1), 'category': 'Software', 'vendor': f'{mark} Vendor', 'amount_paise': 9_900, 'method': 'UPI'}).json()
        a.put('/payments/settings', json={'upi_id': 'isoa@okhdfcbank', 'payee_name': 'Iso A'})
        token = sent['pay_url'].rsplit('/', 1)[1]
        assert anon.post(f'/pay/{token}/claim', json={'method': 'upi', 'amount_paise': 10_000, 'paid_on': _days(0), 'reference': 'UTR1122'}).status_code in (200, 201)
        claim = a.get('/finance/payment-claims').json()[0]
        invite = a.post('/organization/invitations', json={'email': f'{mark.lower()}@iso-a.in', 'role': 'staff'}).json()
        ticket = a.post('/support/tickets', json={'subject': f'{mark} ticket', 'category': 'question', 'message': 'Isolation check question.'}).json()
        member_id, notification_id, bill_id = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
        owner_id = db.memberships.find_one({'org_id': org_a, 'role': 'owner'})['user_id']
        db.memberships.insert_one({'id': member_id, 'org_id': org_a, 'user_id': str(uuid.uuid4()), 'role': 'accountant', 'created_at': 'tscheck'})
        db.notifications.insert_one({'id': notification_id, 'org_id': org_a, 'user_id': owner_id, 'channel': 'in_app', 'category': 'support', 'title': mark,
                                     'detail': '', 'link': '/app', 'read': False, 'created_at': datetime.now(timezone.utc).isoformat()})
        db.platform_bills.insert_one({'id': bill_id, 'org_id': org_a, 'number': 'MR/TS/0001', 'kind': 'receipt', 'source_key': f'tscheck:{bill_id}',
                                      'issued_at': datetime.now(timezone.utc).isoformat(), 'total_paise': 100})
        ids = {'customer_id': customer['id'], 'expense_id': expense['id'], 'invoice_id': sent['id'], 'claim_id': claim['id'], 'notification_id': notification_id,
               'invitation_id': invite['id'], 'member_id': member_id, 'ticket_id': ticket['id'], 'bill_id': bill_id}
        bodies = {
            ('PUT', '/customers/{customer_id}'): {**body, 'name': 'Hijacked'},
            ('POST', '/customers/{customer_id}/notes'): {'type': 'note', 'note': 'intruder'},
            ('POST', '/finance/invoices/{invoice_id}/payments'): {'amount_paise': 100, 'method': 'cash', 'received_on': _days(0), 'note': ''},
            ('PATCH', '/finance/invoices/{invoice_id}/reminder-dates'): {'dates': [_days(3)]},
            ('POST', '/finance/invoices/{invoice_id}/reminder-draft'): {'tone': 'friendly'},
            ('POST', '/finance/invoices/{invoice_id}/reminders'): {'channel': 'phone', 'note': ''},
            ('POST', '/finance/invoices/{invoice_id}/reminders/email'): {'text': 'Hello, this is a payment reminder from an intruder.'},
            ('PATCH', '/finance/invoices/{invoice_id}/status'): {'status': 'sent'},
            ('POST', '/finance/payment-claims/{claim_id}/confirm'): {},
            ('POST', '/finance/payment-claims/{claim_id}/reject'): {'reason': 'intruder'},
            ('PATCH', '/organization/members/{member_id}'): {'role': 'staff'},
            ('POST', '/support/tickets/{ticket_id}/reply'): {'message': 'intruder'},
        }

        problems = []
        for method, path in sorted(ID_ROUTES):
            url = path
            for name in re.findall(r'{(\w+)}', path):
                url = url.replace('{' + name + '}', draft['id'] if path.endswith('/status') else ids[name])
            resp = b.request(method, url, json=bodies.get((method, path)))
            if resp.status_code != 404 or mark in resp.text:
                problems.append(f'{method} {path} -> {resp.status_code}')
        assert not problems, problems

        for path in LISTS:
            resp = b.get(path)
            assert mark not in resp.text and not any(v in resp.text for v in ids.values()), f'{path} shows another business\'s data'

        # Nothing of A's changed.
        assert a.get(f'/customers/{customer["id"]}').json()['name'] == body['name']
        invoices = {i['id']: i for i in a.get('/finance/invoices').json()}
        assert invoices[draft['id']]['status'] == 'draft' and invoices[sent['id']]['paid_paise'] == 0
        assert a.get('/finance/payment-claims').json()[0]['status'] == claim['status']
        assert len(a.get(f'/support/tickets/{ticket["id"]}').json()['messages']) == 1
        assert db.memberships.find_one({'id': member_id})['role'] == 'accountant'
        assert org_b != org_a
