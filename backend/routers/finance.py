"""Tenant-scoped financial records. Monetary values are integer paise and totals are server-calculated."""

import uuid
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response
from pymongo import ReturnDocument

from lib.audit import audit
from lib.dates import today_iso
from lib.db import db, transaction
from lib.tenancy import manage_finance
from models.finance import ExpenseIn, ExpenseOut, FinanceSummary, InvoiceCreateIn, InvoiceOut, InvoiceStatusIn, PaymentIn


router = APIRouter(prefix='/finance', tags=['finance'])
INVOICE_PROJECTION = {'_id': 0, 'org_id': 0}
EXPENSE_PROJECTION = {'_id': 0, 'org_id': 0}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _today() -> date:
    return date.fromisoformat(today_iso('Asia/Kolkata'))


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


def _resolved_status(invoice: dict, today: date) -> str:
    balance = invoice['total_paise'] - invoice['paid_paise']
    if balance <= 0:
        return 'paid'
    if invoice['status'] == 'draft':
        return 'draft'
    if invoice['due_date'] < today.isoformat():
        return 'overdue'
    return 'partial' if invoice['paid_paise'] else 'sent'


def _invoice_out(invoice: dict, today: date) -> dict:
    return {**invoice, 'status': _resolved_status(invoice, today)}


async def _owned_invoice(invoice_id: str, org_id: str, *, session=None) -> dict:
    invoice = await db.invoices.find_one({'id': invoice_id, 'org_id': org_id}, {'_id': 0}, session=session)
    if not invoice:
        raise HTTPException(404, 'Invoice not found')
    return invoice


@router.get('/summary', response_model=FinanceSummary)
async def summary(user: dict = Depends(manage_finance)):
    today = _today()
    invoices = await db.invoices.find({'org_id': user['org_id']}, {'_id': 0}).to_list(2000)
    expenses = await db.expenses.find({'org_id': user['org_id']}, {'_id': 0}).to_list(2000)
    active = [invoice for invoice in invoices if _resolved_status(invoice, today) != 'draft']
    billed = sum(invoice['total_paise'] for invoice in active)
    collected = sum(invoice['paid_paise'] for invoice in active)
    outstanding = sum(invoice['total_paise'] - invoice['paid_paise'] for invoice in active)
    overdue = sum(invoice['total_paise'] - invoice['paid_paise'] for invoice in active if _resolved_status(invoice, today) == 'overdue')
    expense_total = sum(expense['amount_paise'] for expense in expenses)
    return FinanceSummary(
        billed_paise=billed,
        collected_paise=collected,
        outstanding_paise=outstanding,
        overdue_paise=overdue,
        expenses_paise=expense_total,
        net_cash_paise=collected - expense_total,
        output_gst_paise=sum(invoice['cgst_paise'] + invoice['sgst_paise'] + invoice['igst_paise'] for invoice in active),
        input_gst_paise=sum(expense['gst_paise'] for expense in expenses),
        as_of=today.isoformat(),
    )


@router.get('/invoices', response_model=list[InvoiceOut])
async def list_invoices(user: dict = Depends(manage_finance)):
    today = _today()
    invoices = await db.invoices.find({'org_id': user['org_id']}, INVOICE_PROJECTION).sort('issue_date', -1).to_list(2000)
    return [_invoice_out(invoice, today) for invoice in invoices]


@router.post('/invoices', response_model=InvoiceOut, status_code=201)
async def create_invoice(body: InvoiceCreateIn, user: dict = Depends(manage_finance)):
    org = await db.organizations.find_one({'id': user['org_id']}, {'_id': 0})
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
    fy = _financial_year(body.issue_date)
    timestamp = _now()

    async def create(session):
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
            'total_paise': total, 'paid_paise': 0, 'payments': [], 'currency': 'INR', 'created_at': timestamp, 'updated_at': timestamp,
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
        await db.invoices.update_one({'id': invoice_id, 'org_id': user['org_id']}, {'$set': {'status': body.status, 'updated_at': _now()}}, session=session)
        await audit(user['org_id'], user['id'], 'invoice.sent', invoice['number'], session=session)
    await transaction(update)
    return _invoice_out(await _owned_invoice(invoice_id, user['org_id']), _today())


@router.post('/invoices/{invoice_id}/payments', response_model=InvoiceOut, status_code=201)
async def record_payment(invoice_id: str, body: PaymentIn, user: dict = Depends(manage_finance)):
    async def record(session):
        invoice = await _owned_invoice(invoice_id, user['org_id'], session=session)
        if invoice['status'] == 'draft':
            raise HTTPException(400, 'Mark the invoice as sent before recording a payment')
        remaining = invoice['total_paise'] - invoice['paid_paise']
        if body.amount_paise > remaining:
            raise HTTPException(400, 'Payment cannot exceed the remaining balance')
        payment = {'id': str(uuid.uuid4()), **body.model_dump(exclude={'received_on'}), 'received_on': body.received_on.isoformat()}
        paid = invoice['paid_paise'] + body.amount_paise
        await db.invoices.update_one(
            {'id': invoice_id, 'org_id': user['org_id']},
            {'$set': {'paid_paise': paid, 'status': 'paid' if paid == invoice['total_paise'] else 'partial', 'updated_at': _now()}, '$push': {'payments': payment}},
            session=session,
        )
        await audit(user['org_id'], user['id'], 'invoice.payment_recorded', f'{invoice["number"]} · {body.amount_paise} paise', session=session)
    await transaction(record)
    return _invoice_out(await _owned_invoice(invoice_id, user['org_id']), _today())


@router.get('/expenses', response_model=list[ExpenseOut])
async def list_expenses(user: dict = Depends(manage_finance)):
    return await db.expenses.find({'org_id': user['org_id']}, EXPENSE_PROJECTION).sort('date', -1).to_list(2000)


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