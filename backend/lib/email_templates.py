"""Email templates, versioned in code (blueprint §8). Every dynamic value is HTML-escaped here.

Link text never contains user-supplied names: lib.email rejects anchors whose text looks like a
different host than the link (a business called "kiran.store" would otherwise block its own emails).

Each builder returns (subject, html). Money and dates arrive already formatted by lib.receivables,
so a template can never compute or invent a figure. Links must be absolute https URLs.
"""

import re
from html import escape

TEMPLATE_VERSION = 1
STAGE_SUBJECTS = {
    'before_due': 'Reminder: invoice {number} is due on {due_date}',
    'overdue_1': 'Payment reminder: invoice {number} for {balance}',
    'overdue_7': 'Payment reminder: invoice {number} is {timing}',
    'overdue_15': 'Overdue: invoice {number} for {balance}',
    'overdue_30': 'Overdue: invoice {number} for {balance} ({timing})',
}


def one_line(text: str, limit: int = 140) -> str:
    return re.sub(r'\s+', ' ', text or '').strip()[:limit]


def _paragraphs(text: str) -> str:
    blocks = [block.strip() for block in (text or '').replace('\r\n', '\n').split('\n\n') if block.strip()]
    return ''.join(f'<p style="margin:0 0 14px">{"<br>".join(escape(line) for line in block.split(chr(10)))}</p>' for block in blocks)


def _button(label: str, url: str) -> str:
    return (f'<p style="margin:20px 0"><a href="{escape(url)}" style="display:inline-block;background:#0ea5e9;color:#0b0f19;'
            f'padding:11px 18px;border-radius:8px;text-decoration:none;font-weight:bold">{escape(label)}</a></p>')


def _layout(brand: str, body: str, footer: str) -> str:
    return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:24px;'
        'font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#0f172a">'
        f'<p style="font-size:18px;font-weight:bold;margin:0 0 18px">{escape(brand)}</p>{body}'
        f'<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 12px"><p style="font-size:12px;color:#64748b;margin:0">{footer}</p>'
        '</td></tr></table>'
    )


def _rows(rows: list[tuple[str, str]]) -> str:
    cells = ''.join(
        f'<tr><td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;color:#475569">{escape(label)}</td>'
        f'<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:bold">{escape(value)}</td></tr>'
        for label, value in rows
    )
    return f'<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:520px;margin:6px 0 18px">{cells}</table>'


def payment_reminder(facts: dict, stage: str, letter: str, *, contact_email: str, platform: str, unsubscribe_url: str, pay_url: str | None = None) -> tuple[str, str]:
    """Reminder from the business to its customer. `letter` is the deterministic reminder text."""
    subject = one_line(STAGE_SUBJECTS[stage].format(**facts))
    contact = (f'<p style="margin:0 0 14px;color:#475569">Questions about this invoice? Write to {escape(facts["business"])} at '
               f'<a href="mailto:{escape(contact_email)}" style="color:#0369a1">{escape(contact_email)}</a>.</p>')
    footer = (f'{escape(facts["business"])} sent this payment reminder using {escape(platform)}. '
              f'We never ask for passwords or card details by email. '
              f'<a href="{escape(unsubscribe_url)}" style="color:#64748b">Unsubscribe from these payment reminders</a>.')
    pay = _button('View invoice & pay', pay_url) if pay_url else ''
    return subject, _layout(facts['business'], _paragraphs(letter) + pay + contact, footer)


def payment_thanks(*, business: str, greeting_name: str, amount: str, number: str, paid_on: str, remaining: str | None, pay_url: str | None,
                   contact_email: str, platform: str, unsubscribe_url: str) -> tuple[str, str]:
    subject = one_line(f'Payment received for invoice {number} — thank you')
    balance = f'The balance still due on this invoice is {remaining}.' if remaining else 'This invoice is now fully paid.'
    body = _paragraphs(f'Hi {greeting_name},\n\nThank you! We have received {amount} towards invoice {number} on {paid_on}.\n\n{balance}\n\nWarm regards,\n{business}')
    if remaining and pay_url:
        body += _button('View invoice & pay the balance', pay_url)
    if contact_email:
        body += (f'<p style="margin:0 0 14px;color:#475569">Questions? Write to {escape(business)} at '
                 f'<a href="mailto:{escape(contact_email)}" style="color:#0369a1">{escape(contact_email)}</a>.</p>')
    footer = (f'{escape(business)} sent this receipt using {escape(platform)}. It confirms a payment they recorded; it is not a tax invoice. '
              f'<a href="{escape(unsubscribe_url)}" style="color:#64748b">Unsubscribe from these thank-you emails</a>.')
    return subject, _layout(business, body, footer)


def weekly_summary(*, business: str, recipient_name: str, period_label: str, rows: list[tuple[str, str]], overdue: list[dict],
                   follow_ups_due: int, app_url: str, platform: str, unsubscribe_url: str) -> tuple[str, str]:
    subject = one_line(f'Your weekly summary for {business}: {period_label}')
    body = f'<p style="margin:0 0 14px">Hi {escape(recipient_name)},</p><p style="margin:0 0 6px">Here is how {escape(business)} did last week ({escape(period_label)}).</p>'
    body += _rows(rows)
    if overdue:
        items = ''.join(f'<li style="margin:0 0 6px">{escape(o["customer_name"])} · {escape(o["number"])} · <b>{escape(o["balance"])}</b> · {escape(o["timing"])}</li>' for o in overdue)
        body += f'<p style="margin:0 0 6px;font-weight:bold">Oldest overdue invoices</p><ul style="margin:0 0 16px;padding-left:20px">{items}</ul>'
    else:
        body += '<p style="margin:0 0 14px">No invoices are overdue. Well done.</p>'
    if follow_ups_due:
        body += f'<p style="margin:0 0 14px">{follow_ups_due} customer follow-up{"s are" if follow_ups_due != 1 else " is"} due this week.</p>'
    body += _button('Open your dashboard', app_url)
    footer = (f'Sent by {escape(platform)} to members of {escape(business)}. Figures are calculated from your records in {escape(platform)}. '
              f'<a href="{escape(unsubscribe_url)}" style="color:#64748b">Stop weekly summary emails</a>.')
    return subject, _layout(platform, body, footer)


def trial_ending(*, name: str, business: str, plan_name: str, ends_on: str, days_left: int, billing_url: str, platform: str) -> tuple[str, str]:
    when = 'tomorrow' if days_left <= 1 else f'in {days_left} days'
    subject = one_line(f'Your {plan_name} trial for {business} ends {when}')
    body = _paragraphs(
        f'Hi {name},\n\nYour free {plan_name} trial for {business} ends on {ends_on}.\n\n'
        f'To keep {plan_name}, set up autopay in Plan & billing. The first charge happens only when the trial ends. '
        'If you do nothing, your business moves to the Free plan and nothing is charged. Your data stays safe either way.'
    ) + _button('Review plan & billing', billing_url)
    return subject, _layout(platform, body, f'Sent by {escape(platform)} because you own this business account. We never ask for passwords or card details by email.')


def payment_failed(*, name: str, business: str, plan_name: str, access_until: str, billing_url: str, platform: str) -> tuple[str, str]:
    subject = one_line(f'Action needed: the {plan_name} payment for {business} did not go through')
    body = _paragraphs(
        f'Hi {name},\n\nThe latest {plan_name} payment for {business} failed. Your bank or card will be retried automatically, '
        f'and {plan_name} stays on until {access_until}.\n\nTo avoid moving to the Free plan, check your autopay details in Plan & billing.'
    ) + _button('Check autopay', billing_url)
    return subject, _layout(platform, body, f'Sent by {escape(platform)} because you own this business account. We never ask for passwords or card details by email.')


def subscription_bill(*, name: str, business: str, title: str, number: str, amount: str, plan_name: str, period: str, bill_url: str, platform: str) -> tuple[str, str]:
    subject = one_line(f'Your {platform} {title.lower()} {number} for {business}')
    body = _paragraphs(
        f'Hi {name},\n\nThanks for your payment of {amount} for the {plan_name} plan ({period}).\n\n'
        f'Your {title.lower()} {number} is ready. It has also been added to your expenses in {platform} automatically.'
    ) + _button(f'View {title.lower()}', bill_url)
    return subject, _layout(platform, body, f'Sent by {escape(platform)} because you own this business account. We never ask for passwords or card details by email.')


def subscription_refund(*, name: str, business: str, amount: str, reason: str, number: str, bill_url: str, platform: str) -> tuple[str, str]:
    subject = one_line(f'{platform} refund of {amount} for {business}')
    body = _paragraphs(
        f'Hi {name},\n\nWe have refunded {amount} to your original payment method. {reason}\n\n'
        f'Banks usually show refunds within 5–7 working days. Your document {number} is ready, and your expenses in {platform} have been updated.'
    ) + _button('View refund details', bill_url)
    return subject, _layout(platform, body, f'Sent by {escape(platform)} because you own this business account. We never ask for passwords or card details by email.')


def _quote(text: str, limit: int = 1500) -> str:
    text = (text or '').strip()
    return text if len(text) <= limit else text[:limit].rstrip() + '…'


def support_reply(*, name: str, number: str, subject: str, reply: str, url: str, platform: str) -> tuple[str, str]:
    mail_subject = one_line(f'Re: {subject} [{number}]')
    body = _paragraphs(f'Hi {name},\n\n{platform} support replied to your request {number} ("{one_line(subject, 80)}"):\n\n{_quote(reply)}') \
        + _button('Open the conversation', url)
    return mail_subject, _layout(platform, body, f'Sent by {escape(platform)} support. Reply inside {escape(platform)} so your whole team sees the conversation.')


def support_new_message(*, number: str, subject: str, business: str, category: str, text: str, first: bool, url: str, platform: str) -> tuple[str, str]:
    mail_subject = one_line(f'{"New ticket" if first else "Customer replied"} {number}: {subject}')
    body = _paragraphs(f'{business} · {category}\n\n{_quote(text)}') + _button('Open in the admin console', url)
    return mail_subject, _layout(platform, body, f'Internal {escape(platform)} support notification.')


def ops_alert(*, problems: list[tuple[str, str]], resolved: list[str], url: str, platform: str) -> tuple[str, str]:
    """Operations alert to MAXIMUMOS staff (lib/alerts.py): what is broken now and what recovered."""
    if problems:
        subject = one_line(f'[{platform}] Action needed: {problems[0][0]}' + (f' (+{len(problems) - 1} more)' if len(problems) > 1 else ''))
    else:
        subject = one_line(f'[{platform}] Recovered: {", ".join(resolved)}')
    body = ''
    if problems:
        body += _paragraphs('These checks are failing right now:') + _rows(problems)
    if resolved:
        body += _paragraphs('Back to normal: ' + ', '.join(resolved) + '.')
    body += _button('Open System health', url)
    return subject, _layout(platform, body, f'Internal {escape(platform)} operations alert. You get one email when a problem starts, a reminder every 6 hours while it lasts, and one when it is fixed.')
