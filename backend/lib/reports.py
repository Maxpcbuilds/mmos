"""Report library — pure, deterministic and unit-tested. Money is integer paise; dates are IST ISO strings.

Every report has the same shape so one screen and one CSV writer handle all of them:
  {key, title, period: {key, label, start, end}, summary: [{label, value, kind}], sections: [
      {title, columns: [{label, kind}], rows: [[...]], total: [...] | None}], notes: [str]}
kind is 'text' | 'money' | 'number' | 'percent' | 'date'.

Definitions:
  Sales are counted when an invoice is issued (issue_date), excluding drafts; "sales value" is the taxable
  value before GST, and GST collected is the invoice's CGST + SGST + IGST. Money received is counted on
  the payment's received_on date. Expenses are counted on their date; "GST credit" is the GST the owner
  entered on the expense. Outstanding is as of today. Nothing here is AI-generated.
"""

import csv
import io
from collections import defaultdict
from datetime import date, timedelta

from lib.receivables import balance_paise, days_overdue, resolved_status

PERIOD_KEYS = ('this_month', 'last_month', 'this_quarter', 'last_quarter', 'this_fy', 'last_fy', 'custom')
REPORT_KEYS = ('pnl', 'gst', 'outstanding', 'sales', 'customers')
TITLES = {'pnl': 'Profit & loss', 'gst': 'GST summary', 'outstanding': 'Outstanding payments', 'sales': 'Sales report', 'customers': 'Customer report'}
MAX_CUSTOM_DAYS = 3 * 366
MONTHS = ('Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec')
AGEING = (('Not due yet', None, 0), ('1–30 days overdue', 1, 30), ('31–60 days overdue', 31, 60), ('61–90 days overdue', 61, 90), ('Over 90 days overdue', 91, None))


class PeriodError(ValueError):
    pass


def _month_start(day: date) -> date:
    return day.replace(day=1)


def _month_end(day: date) -> date:
    return (day.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)


def _fy_start(day: date) -> date:
    return date(day.year if day.month >= 4 else day.year - 1, 4, 1)


def _quarter_start(day: date) -> date:
    """Indian FY quarters: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar."""
    month = (3 + ((day.month - 4) % 12) // 3 * 3) % 12 + 1
    return date(day.year if month <= day.month else day.year - 1, month, 1)


def _fmt(day: date) -> str:
    return f'{day.day:02d}/{day.month:02d}/{day.year}'


def fy_label(start: date) -> str:
    return f'FY {start.year}-{str(start.year + 1)[-2:]}'


def period_range(key: str, today: date, start: date | None = None, end: date | None = None) -> dict:
    if key == 'this_month':
        s, e, label = _month_start(today), today, f'{MONTHS[today.month - 1]} {today.year} (to date)'
    elif key == 'last_month':
        e = _month_start(today) - timedelta(days=1)
        s, label = _month_start(e), f'{MONTHS[e.month - 1]} {e.year}'
    elif key == 'this_quarter':
        s, e = _quarter_start(today), today
        label = f'{MONTHS[s.month - 1]}–{MONTHS[(s.month + 1) % 12]} {today.year} (to date)'
    elif key == 'last_quarter':
        e = _quarter_start(today) - timedelta(days=1)
        s = _quarter_start(e)
        label = f'{MONTHS[s.month - 1]}–{MONTHS[e.month - 1]} {e.year}'
    elif key == 'this_fy':
        s, e = _fy_start(today), today
        label = f'{fy_label(s)} (to date)'
    elif key == 'last_fy':
        e = _fy_start(today) - timedelta(days=1)
        s, label = _fy_start(e), fy_label(_fy_start(e))
    elif key == 'custom':
        if not start or not end:
            raise PeriodError('Choose a start and end date.')
        if end < start:
            raise PeriodError('The end date is before the start date.')
        if (end - start).days > MAX_CUSTOM_DAYS:
            raise PeriodError('Choose a period of three years or less.')
        s, e, label = start, end, f'{_fmt(start)} – {_fmt(end)}'
    else:
        raise PeriodError('Unknown period.')
    return {'key': key, 'label': label, 'start': s.isoformat(), 'end': e.isoformat()}


def _within(iso: str | None, period: dict) -> bool:
    return bool(iso) and period['start'] <= iso[:10] <= period['end']


def _issued(invoices: list[dict], period: dict, today: date) -> list[dict]:
    return [i for i in invoices if resolved_status(i, today) != 'draft' and _within(i['issue_date'], period)]


def _tax(invoice: dict) -> int:
    return invoice['cgst_paise'] + invoice['sgst_paise'] + invoice['igst_paise']


def _sales_value(invoice: dict) -> int:
    """Taxable value plus round-off: what the business earned, before GST."""
    return invoice['total_paise'] - _tax(invoice)


def _received(invoices: list[dict], period: dict) -> int:
    return sum(p['amount_paise'] for i in invoices for p in i.get('payments') or [] if _within(p.get('received_on'), period))


def _report(key: str, period: dict, summary: list, sections: list, notes: list[str]) -> dict:
    return {'key': key, 'title': TITLES[key], 'period': period, 'summary': summary, 'sections': sections, 'notes': notes}


def _stat(label: str, value, kind: str = 'money') -> dict:
    return {'label': label, 'value': value, 'kind': kind}


def profit_and_loss(invoices: list[dict], expenses: list[dict], period: dict, today: date) -> dict:
    issued = _issued(invoices, period, today)
    spent = [e for e in expenses if _within(e['date'], period)]
    sales = sum(_sales_value(i) for i in issued)
    expense_net = sum(e['amount_paise'] - e.get('gst_paise', 0) for e in spent)
    by_category: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0])
    for e in spent:
        row = by_category[e['category']]
        row[0] += 1
        row[1] += e['amount_paise'] - e.get('gst_paise', 0)
        row[2] += e.get('gst_paise', 0)
    received, paid_out = _received(invoices, period), sum(e['amount_paise'] for e in spent)
    profit = sales - expense_net
    categories = sorted(by_category.items(), key=lambda item: -item[1][1])
    return _report('pnl', period, [
        _stat('Sales (before GST)', sales), _stat('Expenses (before GST credit)', expense_net), _stat('Net profit', profit),
        _stat('Profit margin', round(profit * 100 / sales, 1) if sales else None, 'percent'),
    ], [
        {'title': 'Profit & loss', 'columns': [{'label': 'Line', 'kind': 'text'}, {'label': 'Amount', 'kind': 'money'}], 'rows': [
            ['Sales (taxable value + round-off)', sales], ['GST collected (paid to the government, not income)', sum(_tax(i) for i in issued)],
            ['Expenses (excluding GST credit)', expense_net], ['Net profit', profit]], 'total': None},
        {'title': 'Expenses by category', 'columns': [{'label': 'Category', 'kind': 'text'}, {'label': 'Entries', 'kind': 'number'},
                                                      {'label': 'Amount (before GST credit)', 'kind': 'money'}, {'label': 'GST credit', 'kind': 'money'}],
         'rows': [[name, row[0], row[1], row[2]] for name, row in categories],
         'total': ['Total', sum(r[0] for _, r in categories), expense_net, sum(r[2] for _, r in categories)] if categories else None},
        {'title': 'Cash in and out', 'columns': [{'label': 'Line', 'kind': 'text'}, {'label': 'Amount', 'kind': 'money'}], 'rows': [
            ['Money received from customers', received], ['Expenses paid (including GST)', paid_out], ['Net cash', received - paid_out]], 'total': None},
    ], [f'{len(issued)} invoice(s) issued and {len(spent)} expense(s) in this period. Drafts are not counted.',
        'Profit uses invoice dates (accrual). "Cash in and out" uses the dates money actually moved.'])


def gst_summary(invoices: list[dict], expenses: list[dict], period: dict, today: date) -> dict:
    issued = _issued(invoices, period, today)
    with_gst = [i for i in issued if i.get('gst_enabled')]
    by_rate: dict[int, list[int]] = defaultdict(lambda: [0, 0])
    for invoice in with_gst:
        for line in invoice.get('lines') or []:
            by_rate[line['gst_rate']][0] += line['taxable_paise']
            by_rate[line['gst_rate']][1] += line['tax_paise']
    cgst, sgst, igst = (sum(i[k] for i in with_gst) for k in ('cgst_paise', 'sgst_paise', 'igst_paise'))
    output = cgst + sgst + igst
    credit = sum(e.get('gst_paise', 0) for e in expenses if _within(e['date'], period))
    b2b = [i for i in with_gst if i.get('customer_gstin')]
    b2c = [i for i in with_gst if not i.get('customer_gstin')]
    net = output - credit
    rates = sorted(by_rate.items())
    return _report('gst', period, [
        _stat('Output GST', output), _stat('Input tax credit', credit), _stat('Net GST payable' if net >= 0 else 'Credit to carry forward', abs(net)),
        _stat('Invoices with GST', len(with_gst), 'number'),
    ], [
        {'title': 'Output tax by rate', 'columns': [{'label': 'GST rate', 'kind': 'text'}, {'label': 'Taxable value', 'kind': 'money'}, {'label': 'Tax', 'kind': 'money'}],
         'rows': [[f'{rate}%', row[0], row[1]] for rate, row in rates],
         'total': ['Total', sum(r[0] for _, r in rates), sum(r[1] for _, r in rates)] if rates else None},
        {'title': 'Output tax by type', 'columns': [{'label': 'Tax', 'kind': 'text'}, {'label': 'Amount', 'kind': 'money'}],
         'rows': [['CGST', cgst], ['SGST / UTGST', sgst], ['IGST', igst]], 'total': ['Total', output]},
        {'title': 'Who you sold to (GSTR-1 helper)', 'columns': [{'label': 'Type', 'kind': 'text'}, {'label': 'Invoices', 'kind': 'number'},
                                                                 {'label': 'Taxable value', 'kind': 'money'}, {'label': 'Tax', 'kind': 'money'}],
         'rows': [['B2B (customer has a GSTIN)', len(b2b), sum(i['subtotal_paise'] for i in b2b), sum(_tax(i) for i in b2b)],
                  ['B2C (no GSTIN)', len(b2c), sum(i['subtotal_paise'] for i in b2c), sum(_tax(i) for i in b2c)]], 'total': None},
    ], ['A helper for GSTR-1 and GSTR-3B, not a filed return. Always confirm figures with your CA before filing.',
        'Input tax credit is the GST you entered on expenses in this period; your CA confirms what is eligible.']
       + ([f'{len(issued) - len(with_gst)} invoice(s) were issued without GST (no business GSTIN at the time).'] if len(issued) > len(with_gst) else []))


def outstanding(invoices: list[dict], today: date) -> dict:
    open_ = [i for i in invoices if resolved_status(i, today) not in ('draft', 'paid')]
    buckets = []
    for label, low, high in AGEING:
        rows = [i for i in open_ if (low is None and days_overdue(i, today) <= 0) or
                (low is not None and days_overdue(i, today) >= low and (high is None or days_overdue(i, today) <= high))]
        buckets.append([label, len(rows), sum(balance_paise(i) for i in rows)])
    per_customer: dict[str, dict] = {}
    for i in open_:
        row = per_customer.setdefault(i['customer_id'], {'name': i['customer_name'], 'count': 0, 'balance': 0, 'oldest': None})
        row['count'] += 1
        row['balance'] += balance_paise(i)
        overdue = max(0, days_overdue(i, today))
        row['oldest'] = overdue if row['oldest'] is None else max(row['oldest'], overdue)
    customers = sorted(per_customer.values(), key=lambda r: (-r['balance'], r['name']))
    total = sum(balance_paise(i) for i in open_)
    overdue_total = sum(b[2] for b in buckets[1:])
    period = {'key': 'as_of', 'label': f'As of {_fmt(today)}', 'start': today.isoformat(), 'end': today.isoformat()}
    return _report('outstanding', period, [
        _stat('Total outstanding', total), _stat('Overdue', overdue_total), _stat('Unpaid invoices', len(open_), 'number'),
        _stat('Customers who owe you', len(customers), 'number'),
    ], [
        {'title': 'By days overdue', 'columns': [{'label': 'Age', 'kind': 'text'}, {'label': 'Invoices', 'kind': 'number'}, {'label': 'Balance', 'kind': 'money'}],
         'rows': buckets, 'total': ['Total', len(open_), total]},
        {'title': 'By customer', 'columns': [{'label': 'Customer', 'kind': 'text'}, {'label': 'Unpaid invoices', 'kind': 'number'},
                                             {'label': 'Balance', 'kind': 'money'}, {'label': 'Oldest overdue (days)', 'kind': 'number'}],
         'rows': [[r['name'], r['count'], r['balance'], r['oldest']] for r in customers], 'total': None},
    ], ['Outstanding is always shown as of today, whatever period is selected.'])


def _month_key(iso: str) -> str:
    return iso[:7]


def sales(invoices: list[dict], period: dict, today: date) -> dict:
    issued = _issued(invoices, period, today)
    months: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0])
    items: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    customers: dict[str, list] = {}
    for i in issued:
        month = months[_month_key(i['issue_date'])]
        month[0] += 1
        month[1] += _sales_value(i)
        month[2] += i['total_paise']
        for line in i.get('lines') or []:
            name = ' '.join((line.get('description') or 'Item').split())[:80]
            items[name][0] += line.get('qty', 1)
            items[name][1] += line['taxable_paise']
        row = customers.setdefault(i['customer_id'], [i['customer_name'], 0, 0])
        row[1] += 1
        row[2] += _sales_value(i)
    total = sum(_sales_value(i) for i in issued)
    month_rows = [[f'{MONTHS[int(k[5:7]) - 1]} {k[:4]}', v[0], v[1], v[2]] for k, v in sorted(months.items())]
    item_rows = sorted(([name, v[0], v[1], round(v[1] * 100 / total, 1) if total else 0] for name, v in items.items()), key=lambda r: -r[2])
    customer_rows = sorted(([*v, round(v[2] * 100 / total, 1) if total else 0] for v in customers.values()), key=lambda r: -r[2])
    return _report('sales', period, [
        _stat('Sales (before GST)', total), _stat('Invoices issued', len(issued), 'number'),
        _stat('Average invoice (before GST)', total // len(issued) if issued else None), _stat('Customers billed', len(customers), 'number'),
    ], [
        {'title': 'By month', 'columns': [{'label': 'Month', 'kind': 'text'}, {'label': 'Invoices', 'kind': 'number'}, {'label': 'Sales (before GST)', 'kind': 'money'},
                                          {'label': 'Billed (incl. GST)', 'kind': 'money'}],
         'rows': month_rows, 'total': ['Total', len(issued), total, sum(i['total_paise'] for i in issued)] if month_rows else None},
        {'title': 'By item or service', 'columns': [{'label': 'Item', 'kind': 'text'}, {'label': 'Quantity', 'kind': 'number'}, {'label': 'Sales (before GST)', 'kind': 'money'},
                                                    {'label': 'Share', 'kind': 'percent'}], 'rows': item_rows[:50], 'total': None},
        {'title': 'By customer', 'columns': [{'label': 'Customer', 'kind': 'text'}, {'label': 'Invoices', 'kind': 'number'}, {'label': 'Sales (before GST)', 'kind': 'money'},
                                             {'label': 'Share', 'kind': 'percent'}], 'rows': customer_rows[:50], 'total': None},
    ], ['Items are grouped by the description written on invoice lines.'] + (['Showing the top 50 items and customers.'] if max(len(item_rows), len(customer_rows)) > 50 else []))


SEGMENT_LABELS = {'lead': 'Leads', 'project': 'Project clients', 'retainer': 'Retainer clients', 'inactive': 'Inactive'}


def customers_report(customers: list[dict], invoices: list[dict], period: dict, today: date) -> dict:
    active = [i for i in invoices if resolved_status(i, today) != 'draft']
    issued = _issued(invoices, period, today)
    new = [c for c in customers if _within(c.get('created_at'), period)]
    segments = defaultdict(int)
    for c in customers:
        segments[c.get('segment', 'lead')] += 1
    stats: dict[str, dict] = {c['id']: {'name': c['name'], 'segment': SEGMENT_LABELS.get(c.get('segment'), c.get('segment', '')), 'period': 0, 'lifetime': 0,
                                        'outstanding': 0, 'last': None} for c in customers}
    for i in active:
        row = stats.get(i['customer_id'])
        if not row:
            continue
        row['lifetime'] += _sales_value(i)
        row['outstanding'] += balance_paise(i) if resolved_status(i, today) != 'paid' else 0
        row['last'] = max(row['last'] or '', i['issue_date'])
    for i in issued:
        if i['customer_id'] in stats:
            stats[i['customer_id']]['period'] += _sales_value(i)
    rows = sorted(stats.values(), key=lambda r: (-r['period'], -r['lifetime'], r['name']))
    billed = sum(1 for r in rows if r['period'])
    return _report('customers', period, [
        _stat('Customers', len(customers), 'number'), _stat('New in this period', len(new), 'number'),
        _stat('Billed in this period', billed, 'number'), _stat('Owed by customers', sum(r['outstanding'] for r in rows)),
    ], [
        {'title': 'Segments', 'columns': [{'label': 'Segment', 'kind': 'text'}, {'label': 'Customers', 'kind': 'number'}],
         'rows': [[SEGMENT_LABELS.get(k, k), v] for k, v in sorted(segments.items(), key=lambda kv: -kv[1])], 'total': ['Total', len(customers)]},
        {'title': 'Customer list', 'columns': [{'label': 'Customer', 'kind': 'text'}, {'label': 'Segment', 'kind': 'text'}, {'label': 'Sales in period', 'kind': 'money'},
                                               {'label': 'Lifetime sales', 'kind': 'money'}, {'label': 'Outstanding', 'kind': 'money'}, {'label': 'Last invoice', 'kind': 'date'}],
         'rows': [[r['name'], r['segment'], r['period'], r['lifetime'], r['outstanding'], r['last']] for r in rows[:200]], 'total': None},
    ], ['Sales are before GST. Lifetime figures include every issued invoice.'] + (['Showing the first 200 customers.'] if len(rows) > 200 else []))


def build(key: str, *, invoices: list[dict], expenses: list[dict], customers: list[dict], period: dict, today: date) -> dict:
    if key == 'pnl':
        return profit_and_loss(invoices, expenses, period, today)
    if key == 'gst':
        return gst_summary(invoices, expenses, period, today)
    if key == 'outstanding':
        return outstanding(invoices, today)
    if key == 'sales':
        return sales(invoices, period, today)
    if key == 'customers':
        return customers_report(customers, invoices, period, today)
    raise KeyError(key)


def _cell(value, kind: str) -> str:
    if value is None:
        return ''
    if kind == 'money':
        sign = '-' if value < 0 else ''
        rupees, paise = divmod(abs(int(value)), 100)
        return f'{sign}{rupees}.{paise:02d}'
    if kind == 'date' and value:
        return _fmt(date.fromisoformat(str(value)[:10]))
    text = str(value)
    # Spreadsheet formula injection: a cell starting with = + - @ (or a control char) could run as a formula.
    return f"'{text}" if text[:1] in ('=', '+', '-', '@', '\t', '\r') else text


def to_csv(report: dict, business: str) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow([_cell(business, 'text'), report['title'], report['period']['label']])
    writer.writerow([])
    for stat in report['summary']:
        writer.writerow([stat['label'], _cell(stat['value'], stat['kind']) if stat['kind'] != 'percent' or stat['value'] is None else f'{stat["value"]}%'])
    for section in report['sections']:
        writer.writerow([])
        writer.writerow([section['title']])
        writer.writerow([c['label'] + (' (₹)' if c['kind'] == 'money' else '') for c in section['columns']])
        for row in section['rows'] + ([section['total']] if section.get('total') else []):
            writer.writerow([_cell(v, c['kind']) if c['kind'] != 'percent' else (f'{v}%' if v is not None else '') for v, c in zip(row, section['columns'])])
    writer.writerow([])
    for note in report['notes']:
        writer.writerow([note])
    return '﻿' + out.getvalue()  # BOM so Excel opens ₹ and Indian names correctly
