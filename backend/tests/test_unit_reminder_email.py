"""Unit tests for "Email it now" on Payment reminders: the message that is emailed, the status the queue shows,
and the history entry, which is written only once the email has really been sent."""

import os
from datetime import datetime, timezone

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:1')
os.environ.setdefault('DB_NAME', 'unit')
os.environ.setdefault('JWT_SECRET', 'unit-test-secret-value')
os.environ.setdefault('EMERGENT_EMAIL_KEY', 'unit-test')
os.environ.setdefault('EMAIL_FROM_NAME', 'MAXIMUMOS')
os.environ.setdefault('PUBLIC_APP_URL', 'https://app.maximumos.in')

from mongomock_motor import AsyncMongoMockClient  # noqa: E402

from lib import notify  # noqa: E402
from routers.reminders import _email_note, _letter  # noqa: E402

NOW = datetime(2026, 11, 16, 4, 0, tzinfo=timezone.utc)


def test_the_pay_link_line_is_dropped_because_the_email_has_a_pay_button():
    text = 'Hi Lakshmi,\n\nInvoice INV/2026-27/0042 for ₹45,000.00 is overdue.\n\nView the invoice and pay: https://x/pay/abc\n'
    assert _letter(text) == 'Hi Lakshmi,\n\nInvoice INV/2026-27/0042 for ₹45,000.00 is overdue.'
    assert _letter('Line one\r\nLine two') == 'Line one\nLine two'


def test_queue_status_says_what_really_happened():
    assert _email_note({'status': 'queued', 'to': 'a@b.in'}) == 'Email to a@b.in is queued and goes out within a minute.'
    assert _email_note({'status': 'queued', 'to': 'a@b.in', 'last_error': 'Provider busy'}) == 'Email to a@b.in is being retried: Provider busy'
    assert _email_note({'status': 'failed', 'to': 'a@b.in', 'last_error': 'Mailbox not found'}) == 'Email to a@b.in failed: Mailbox not found'
    assert _email_note({'status': 'skipped', 'to': 'a@b.in', 'last_error': 'Invoice was paid before sending'}) == 'Email to a@b.in was not sent: Invoice was paid before sending'


async def test_history_names_the_person_for_email_it_now_and_automation_otherwise(monkeypatch):
    db = AsyncMongoMockClient(tz_aware=True)['unit_reminder_email']
    monkeypatch.setattr(notify, 'db', db)
    await db.invoices.insert_many([{'id': 'i1', 'org_id': 'o1', 'reminders': []}, {'id': 'i2', 'org_id': 'o1', 'reminders': []}])
    await notify._after_sent({'id': 'n1', 'org_id': 'o1', 'kind': 'payment_reminder', 'channel': 'email',
                              'meta': {'invoice_id': 'i1', 'by_user_id': 'u1', 'by_name': 'Ananya Rao'}}, NOW)
    await notify._after_sent({'id': 'n2', 'org_id': 'o1', 'kind': 'payment_reminder', 'channel': 'email',
                              'meta': {'invoice_id': 'i2', 'stage_label': '7 days overdue'}}, NOW)
    manual = (await db.invoices.find_one({'id': 'i1'}))['reminders'][0]
    auto = (await db.invoices.find_one({'id': 'i2'}))['reminders'][0]
    assert (manual['channel'], manual['by_user_id'], manual['note']) == ('email', 'u1', 'Emailed from MAXIMUMOS by Ananya Rao')
    assert (auto['by_user_id'], auto['note']) == ('automation', 'Automatic email (7 days overdue)')
