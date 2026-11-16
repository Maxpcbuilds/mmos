"""Tenant-scoped financial records. Monetary values are integer paise and totals are server-calculated."""

import uuid
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Response
from pymongo import ReturnDocument

from lib.audit import audit
from lib import entitlements, payments
from lib.db import LIST_LIMIT, db, transaction
from lib.receivables import WALK_IN_ID, WALK_IN_NAME, resolved_status, summarise, today_ist
from lib.tenancy import manage_finance
from lib.payment_rules import clean_reminder_dates
from models.finance import ExpenseIn, ExpenseOut, FinanceSummary, InvoiceCreateIn, InvoiceOut, InvoiceStatusIn, PaymentIn
from models.payments import ClaimConfirmIn, ClaimRejectIn, PaymentClaimOut, ReminderDatesIn


router = APIRouter(prefix='/finance', tags=['finance'])
INVOICE_PROJECTION = {'_id': 0, 'org_id': 0}
EXPENSE_PROJECTION = {'_id': 0, 'org_id': 0}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _today() -> date:
    return today_ist()


def _financial_year(value: date) -> str:
    start = value.year if value.month >= 4 else value.year - 1
    return f'{start}-{str(start + 1)[-2:]}'


def _round_to_rupee(paise: int) -> int:
    return ((paise + 50) // 100) * 100


def _calculated_lines(lines, gst_enabled: bool) -> tuple[list[dict], int, int]:
    prepared, subtotal, tax_total = [], 0, 0
    for line in lines:
        taxable = line.qty * line.rate_paise
        tax = (taxable * line.gst_rate + 50) // 100 if gst_enabled else 0
        prepared.append({**line.model_dump(), 'taxable_paise': taxable, 'tax_paise': tax})
        subtotal += taxable
        tax_total += tax
    return prepared, subtotal, tax_total


def _invoice_out(invoice: dict, today: date) -> dict:
    return {**invoice, 'status': resolved_status(invoice, today), 'pay_url': payments.pay_url(invoice['pay_token']) if invoice.get('pay_token') else None}


async def _owned_invoice(invoice_id: str, org_id: str, *, session=None) -> dict:
    invoice = await db.invoices.find_one({'id': invoice_id, 'org_id': org_id}, {'_id': 0}, session=session)
    if not invoice:
        raise HTTPException(404, 'Invoice not found')
    return invoice


@router.get('/summary', response_model=FinanceSummary)
async def summary(user: dict = Depends(manage_finance)):
    today = _today()
    invoices = await db.invoices.find({'org_id': user['org_id']}, {'_id': 0}).to_list(None)
    expenses = await db.expenses.find({'org_id': user['org_id']}, {'_id': 0}).to_list(None)
    return FinanceSummary(**summarise(invoices, expenses, today), as_of=today.isoformat())


@router.get('/invoices', response_model=list[InvoiceOut])
async def list_invoices(user: dict = Depends(manage_finance)):
    today = _today()
    invoices = await db.invoices.find({'org_id': user['org_id']}, INVOICE_PROJECTION).sort('issue_date', -1).to_list(LIST_LIMIT)
    return [_invoice_out(invoice, today) for invoice in invoices]


@router.post('/invoices', response_model=InvoiceOut, status_code=201)
async def create_invoice(body: InvoiceCreateIn, user: dict = Depends(manage_finance)):
    org = await db.organizations.find_one({'id': user['org_id']}, {'_id': 0})
    if body.customer_id == WALK_IN_ID:  # a counter sale: billed in the shop's own state, no saved customer
        customer = {'id': WALK_IN_ID, 'name': WALK_IN_NAME, 'gstin': None, 'state_code': (org or {}).get('state_code') or '', 'segment': 'active'}
    else:
        customer = await db.customers.find_one({'id': body.customer_id, 'org_id': user['org_id']}, {'_id': 0})
    if not customer:
        raise HTTPException(404, 'Customer not found')
    if customer['segment'] == 'inactive':
        raise HTTPException(400, 'Inactive customers cannot receive a new invoice')

    gst_enabled = bool(org and org.get('gstin'))
    intra_state = not gst_enabled or customer['state_code'] == org.get('state_code')
    lines, subtotal, tax_total = _calculated_lines(body.lines, gst_enabled)
    cgst = tax_total // 2 if intra_state else 0
    sgst = tax_total - cgst if intra_state else 0
    igst = tax_total if not intra_state else 0
    gross = subtotal + tax_total
    total = _round_to_rupee(gross)
    issue_date = body.issue_date.isoformat()
    try:
        reminder_dates = clean_reminder_dates(body.reminder_dates, earliest=body.issue_date, latest=body.due_date + timedelta(days=365))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    fy = _financial_year(body.issue_date)
    timestamp = _now()

    async def create(session):
        await entitlements.ensure_room(user['org_id'], 'invoices_per_month', session=session)
        counter = await db.invoice_counters.find_one_and_update(
            {'org_id': user['org_id'], 'fy': fy},
            {'$inc': {'sequence': 1}, '$setOnInsert': {'created_at': timestamp}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        invoice = {
            'id': str(uuid.uuid4()), 'org_id': user['org_id'], 'customer_id': customer['id'],
            'customer_name': customer['name'], 'customer_gstin': customer.get('gstin'), 'customer_state_code': customer['state_code'],
            'number': f'INV/{fy}/{counter["sequence"]:04d}', 'seller_gstin': org.get('gstin') if org else None,
            'fy': fy, 'issue_date': issue_date, 'due_date': body.due_date.isoformat(), 'status': 'draft',
            'intra_state': intra_state, 'gst_enabled': gst_enabled, 'lines': lines, 'subtotal_paise': subtotal,
            'cgst_paise': cgst, 'sgst_paise': sgst, 'igst_paise': igst, 'round_off_paise': total - gross,
            'total_paise': total, 'paid_paise': 0, 'payments': [], 'reminder_dates': reminder_dates, 'currency': 'INR', 'created_at': timestamp, 'updated_at': timestamp,
        }
        await db.invoices.insert_one(invoice, session=session)
        await audit(user['org_id'], user['id'], 'invoice.created', invoice['number'], session=session)
        return invoice

    return _invoice_out(await transaction(create), _today())


@router.patch('/invoices/{invoice_id}/status', response_model=InvoiceOut)
async def mark_invoice_sent(invoice_id: str, body: InvoiceStatusIn, user: dict = Depends(manage_finance)):
    async def update(session):
        invoice = await _owned_invoice(invoice_id, user['org_id'], session=session)
        if invoice['status'] != 'draft':
            raise HTTPException(409, 'Only draft invoices can be marked as sent')
        # Sending creates the customer's payment-page link (/pay/<token>).
        await db.invoices.update_one({'id': invoice_id, 'org_id': user['org_id']},
                                     {'$set': {'status': body.status, 'updated_at': _now(), 'pay_token': invoice.get('pay_token') or payments.new_pay_token()}}, session=session)
        await audit(user['org_id'], user['id'], 'invoice.sent', invoice['number'], session=session)
    await transaction(update)
    return _invoice_out(await _owned_invoice(invoice_id, user['org_id']), _today())


@router.post('/invoices/{invoice_id}/payments', response_model=InvoiceOut, status_code=201)
async def record_payment(invoice_id: str, body: PaymentIn, user: dict = Depends(manage_finance)):
    async def record(session):
        return await payments.apply_payment(user['org_id'], invoice_id, amount_paise=body.amount_paise, method=body.method, received_on=body.received_on.isoformat(),
                                            note=body.note, actor_user_id=user['id'], source='manual', session=session)
    _, payment = await transaction(record)
    invoice = await _owned_invoice(invoice_id, user['org_id'])
    await payments.after_payment(user['org_id'], invoice, payment, user['id'])
    return _invoice_out(invoice, _today())


@router.patch('/invoices/{invoice_id}/reminder-dates', response_model=InvoiceOut)
async def set_reminder_dates(invoice_id: str, body: ReminderDatesIn, user: dict = Depends(manage_finance)):
    invoice = await _owned_invoice(invoice_id, user['org_id'])
    if resolved_status(invoice, _today()) == 'paid':
        raise HTTPException(400, 'This invoice is already paid')
    try:
        dates = clean_reminder_dates(body.dates, earliest=_today(), latest=_today() + timedelta(days=365))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    await db.invoices.update_one({'id': invoice_id, 'org_id': user['org_id']}, {'$set': {'reminder_dates': dates, 'updated_at': _now()}})
    await audit(user['org_id'], user['id'], 'invoice.reminder_dates', f'{invoice["number"]} · {", ".join(dates) or "standard schedule"}')
    return _invoice_out(await _owned_invoice(invoice_id, user['org_id']), _today())


@router.get('/payment-claims', response_model=list[PaymentClaimOut])
async def list_payment_claims(user: dict = Depends(manage_finance)):
    rows = await db.payment_claims.find({'org_id': user['org_id']}, {'_id': 0}).sort('created_at', -1).limit(100).to_list(100)
    balances = {i['id']: i['total_paise'] - i['paid_paise'] for i in await db.invoices.find(
        {'org_id': user['org_id'], 'id': {'$in': sorted({r['invoice_id'] for r in rows})}}, {'_id': 0, 'id': 1, 'total_paise': 1, 'paid_paise': 1}).to_list(100)}
    rows.sort(key=lambda r: (r['status'] != 'pending', r['created_at']), reverse=False)
    return [PaymentClaimOut(**r, invoice_balance_paise=balances.get(r['invoice_id'])) for r in rows]


@router.post('/payment-claims/{claim_id}/confirm', response_model=InvoiceOut)
async def confirm_payment_claim(claim_id: str, body: ClaimConfirmIn, user: dict = Depends(manage_finance)):
    async def confirm(session):
        return await payments.confirm_claim(user['org_id'], claim_id, user, amount_paise=body.amount_paise,
                                            received_on=body.received_on.isoformat() if body.received_on else None, session=session)
    invoice, payment = await transaction(confirm)
    await payments.after_payment(user['org_id'], invoice, payment, user['id'])
    return _invoice_out(await _owned_invoice(invoice['id'], user['org_id']), _today())


@router.post('/payment-claims/{claim_id}/reject', status_code=204)
async def reject_payment_claim(claim_id: str, body: ClaimRejectIn, user: dict = Depends(manage_finance)):
    await payments.reject_claim(user['org_id'], claim_id, user, body.reason)
    return Response(status_code=204)


@router.get('/expenses', response_model=list[ExpenseOut])
async def list_expenses(user: dict = Depends(manage_finance)):
    return await db.expenses.find({'org_id': user['org_id']}, EXPENSE_PROJECTION).sort('date', -1).to_list(LIST_LIMIT)


@router.post('/expenses', response_model=ExpenseOut, status_code=201)
async def create_expense(body: ExpenseIn, user: dict = Depends(manage_finance)):
    timestamp = _now()
    expense = {'id': str(uuid.uuid4()), 'org_id': user['org_id'], **body.model_dump(exclude={'date'}), 'date': body.date.isoformat(), 'created_at': timestamp, 'updated_at': timestamp}
    async def create(session):
        await db.expenses.insert_one(expense, session=session)
        await audit(user['org_id'], user['id'], 'expense.created', f'{expense["vendor"]} · {expense["amount_paise"]} paise', session=session)
    await transaction(create)
    expense.pop('_id', None)
    expense.pop('org_id')
    return expense


@router.delete('/expenses/{expense_id}', status_code=204)
async def delete_expense(expense_id: str, user: dict = Depends(manage_finance)):
    async def remove(session):
        expense = await db.expenses.find_one({'id': expense_id, 'org_id': user['org_id']}, session=session)
        if not expense:
            raise HTTPException(404, 'Expense not found')
        await db.expenses.delete_one({'id': expense_id, 'org_id': user['org_id']}, session=session)
        await audit(user['org_id'], user['id'], 'expense.deleted', expense['vendor'], session=session)
    await transaction(remove)
    return Response(status_code=204)