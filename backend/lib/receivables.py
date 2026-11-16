"""Deterministic finance rules shared by Finance, Payment reminders and the AI context.

Money is integer paise everywhere. Nothing here is AI-generated: the assistant only ever
quotes figures produced by these functions.
"""

from datetime import date

from lib.dates import today_iso

DUE_SOON_DAYS = 7
# Counter sales: an invoice can be made out to "Walk-in customer" instead of a saved customer. There is no
# customer record behind it, so it never counts toward the plan's customer limit, and it has no contact
# details, so it never gets payment reminders.
WALK_IN_ID = 'walk-in'
WALK_IN_NAME = 'Walk-in customer'


def today_ist() -> date:
    return date.fromisoformat(today_iso('Asia/Kolkata'))


def balance_paise(invoice: dict) -> int:
    return invoice['total_paise'] - invoice['paid_paise']


def resolved_status(invoice: dict, today: date) -> str:
    if balance_paise(invoice) <= 0:
        return 'paid'
    if invoice['status'] == 'draft':
        return 'draft'
    if invoice['due_date'] < today.isoformat():
        return 'overdue'
    return 'partial' if invoice['paid_paise'] else 'sent'


def days_overdue(invoice: dict, today: date) -> int:
    """Positive when past due, zero on the due date, negative when due in the future."""
    return (today - date.fromisoformat(invoice['due_date'])).days


def summarise(invoices: list[dict], expenses: list[dict], today: date) -> dict:
    active = [invoice for invoice in invoices if resolved_status(invoice, today) != 'draft']
    collected = sum(invoice['paid_paise'] for invoice in active)
    expense_total = sum(expense['amount_paise'] for expense in expenses)
    return {
        'billed_paise': sum(invoice['total_paise'] for invoice in active),
        'collected_paise': collected,
        'outstanding_paise': sum(balance_paise(invoice) for invoice in active),
        'overdue_paise': sum(balance_paise(invoice) for invoice in active if resolved_status(invoice, today) == 'overdue'),
        'expenses_paise': expense_total,
        'net_cash_paise': collected - expense_total,
        'output_gst_paise': sum(invoice['cgst_paise'] + invoice['sgst_paise'] + invoice['igst_paise'] for invoice in active),
        'input_gst_paise': sum(expense['gst_paise'] for expense in expenses),
    }


def reminder_candidates(invoices: list[dict], today: date) -> list[dict]:
    """Unpaid, sent invoices that are overdue or due within DUE_SOON_DAYS, most urgent first."""
    rows = []
    for invoice in invoices:
        status = resolved_status(invoice, today)
        if status in ('draft', 'paid'):
            continue
        overdue_by = days_overdue(invoice, today)
        if overdue_by < -DUE_SOON_DAYS:
            continue
        rows.append({**invoice, 'status': status, 'days_overdue': overdue_by, 'bucket': 'overdue' if status == 'overdue' else 'due_soon'})
    return sorted(rows, key=lambda row: (-row['days_overdue'], -balance_paise(row), row['number']))


def format_inr(paise: int) -> str:
    """Indian digit grouping: 12345678 paise -> '₹1,23,456.78'."""
    sign = '-' if paise < 0 else ''
    rupees, fraction = divmod(abs(paise), 100)
    digits = str(rupees)
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        digits = ','.join(groups + [tail])
    return f'{sign}₹{digits}.{fraction:02d}'


def format_date(iso: str) -> str:
    year, month, day = iso[:10].split('-')
    return f'{day}/{month}/{year}'
