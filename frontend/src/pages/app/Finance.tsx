import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { FilePlus2, Eye, Plus, Trash2, TrendingUp, Wallet, AlertTriangle, Landmark, BadgeIndianRupee, Send, Link2, CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader, Panel, PanelTitle, StatCard, StatusBadge } from "@/components/common";
import { Field, SimpleSelect, inputCls } from "@/components/fields";
import { apiDelete, apiPatch, apiPost } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { useSearchParams } from "react-router-dom";
import { PaymentReminders } from "@/components/finance/PaymentReminders";
import { PaymentClaims } from "@/components/finance/PaymentClaims";
import { ReminderDatesDialog, ReminderDatesInput } from "@/components/finance/ReminderDates";
import { usePaymentClaims } from "@/lib/payments";
import { FINANCE_KEY, useExpenses, useFinanceSummary, useInvoices, useReminderQueue } from "@/lib/finance";
import type { ExpenseIn, ExpenseMethod, ExpenseOut, InvoiceCreateIn, InvoiceOut, ManualPaymentMethod, PaymentIn, PaymentOut } from "@/lib/finance";
import { useCustomers } from "@/lib/customers";
import { formatDate, formatINR, formatINR0, formatINRCompact } from "@/lib/format";
import { cn } from "@/lib/utils";

type DraftLine = { id: string; description: string; sac: string; qty: string; rate: string; gst: string };
let lineSequence = 0;
const newDraftLine = (): DraftLine => ({ id: `line-${++lineSequence}`, description: "", sac: "998361", qty: "1", rate: "", gst: "18" });
const GST_OPTIONS = ["0", "5", "12", "18", "28"].map((r) => ({ value: r, label: `${r}%` }));
const PAYMENT_OPTIONS: { value: ManualPaymentMethod; label: string }[] = [{ value: "upi", label: "UPI" }, { value: "bank_transfer", label: "Bank transfer" }, { value: "card", label: "Card" }, { value: "cash", label: "Cash" }];
const EXPENSE_OPTIONS: { value: ExpenseMethod; label: string }[] = [{ value: "UPI", label: "UPI" }, { value: "Bank transfer", label: "Bank transfer" }, { value: "Card", label: "Card" }, { value: "Cash", label: "Cash" }];
const EXPENSE_CATEGORIES = ["Salaries", "Rent", "Software", "Marketing", "Freelancers", "Travel", "Equipment", "Professional fees", "Other"].map((label) => ({ value: label, label }));

const rupeesToPaise = (value: string) => Math.round(Number(value) * 100);
const PAYMENT_LABEL: Record<string, string> = { upi: "UPI", bank_transfer: "Bank transfer", card: "Card", cash: "Cash", online: "Online (Razorpay)" };
const SOURCE_LABEL: Record<PaymentOut["source"], string> = { manual: "", claim: " · customer confirmed", online: " · recorded automatically" };

function copyLink(url: string) {
  void navigator.clipboard?.writeText(url).then(() => toast.success("Payment link copied", { description: "Share it on WhatsApp or email — the customer can pay by UPI, bank or online." }));
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between text-slate-400"><span>{label}</span><span className="text-slate-200">{value}</span></div>;
}

function InvoicePreview({ invoice, onClose }: { invoice: InvoiceOut | null; onClose: () => void }) {
  return (
    <Dialog open={!!invoice} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-slate-800 bg-[#0F172A] sm:max-w-2xl" data-testid="invoice-preview-dialog">
        {invoice && (
          <>
            <DialogHeader>
              <DialogTitle className="text-slate-50">Tax invoice preview</DialogTitle>
              <DialogDescription>Sample invoice · GST layout · e-invoice IRN/QR slots reserved for a later phase</DialogDescription>
            </DialogHeader>
            <div className="rounded-xl border border-slate-700 bg-[#0B0F19] p-5 text-sm" data-testid="invoice-preview-document">
              <div className="flex flex-col justify-between gap-4 border-b border-slate-800 pb-4 sm:flex-row">
                <div>
                  <p className="font-heading text-lg font-semibold text-white">Invoice</p>
                  <p className="mt-1 font-mono text-xs text-slate-400">{invoice.gst_enabled ? `GSTIN ${invoice.seller_gstin}` : "Non-GST business profile"}</p>
                </div>
                <div className="sm:text-right">
                  <p className="eyebrow">{invoice.gst_enabled ? "Tax invoice" : "Invoice"}</p>
                  <p className="font-mono text-sm text-sky-300" data-testid="invoice-preview-number">{invoice.number}</p>
                  <p className="text-xs text-slate-400">Date {formatDate(invoice.issue_date)} · Due {formatDate(invoice.due_date)}</p>
                  <div className="mt-1"><StatusBadge status={invoice.status} /></div>
                </div>
              </div>
              <div className="grid gap-4 border-b border-slate-800 py-4 sm:grid-cols-2">
                <div>
                  <p className="eyebrow mb-1">Bill to</p>
                  <p className="text-slate-100">{invoice.customer_name}</p>
                  <p className="font-mono text-xs text-slate-400">GSTIN {invoice.customer_gstin ?? "Unregistered"}</p>
                </div>
                <div className="sm:text-right">
                  <p className="eyebrow mb-1">Place of supply</p>
                  <p className="text-slate-100">State code {invoice.customer_state_code}</p>
                  <p className="text-xs text-slate-400">{invoice.intra_state ? "Intra-state · CGST + SGST" : "Inter-state · IGST"}</p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-xs">
                  <thead>
                    <tr className="text-left text-slate-500">
                      <th className="py-2 font-medium">Description</th>
                      <th className="py-2 font-medium">SAC</th>
                      <th className="py-2 text-right font-medium">Qty</th>
                      <th className="py-2 text-right font-medium">Rate</th>
                      <th className="py-2 text-right font-medium">GST</th>
                      <th className="py-2 text-right font-medium">Taxable value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.lines.map((l) => (
                      <tr key={`${l.sac}-${l.description}`} className="border-t border-slate-800/70 text-slate-300">
                        <td className="py-2">{l.description}</td>
                        <td className="py-2 font-mono">{l.sac}</td>
                        <td className="py-2 text-right font-mono">{l.qty}</td>
                        <td className="py-2 text-right font-mono">{formatINR(l.rate_paise)}</td>
                        <td className="py-2 text-right font-mono">{l.gst_rate}%</td>
                        <td className="py-2 text-right font-mono">{formatINR(l.taxable_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="ml-auto mt-4 flex max-w-xs flex-col gap-1.5 border-t border-slate-800 pt-4 font-mono text-xs" data-testid="invoice-preview-totals">
                <Row label="Taxable value" value={formatINR(invoice.subtotal_paise)} />
                {invoice.intra_state ? (
                  <>
                    <Row label="CGST" value={formatINR(invoice.cgst_paise)} />
                    <Row label="SGST" value={formatINR(invoice.sgst_paise)} />
                  </>
                ) : <Row label="IGST" value={formatINR(invoice.igst_paise)} />}
                <Row label="Round-off" value={`${invoice.round_off_paise >= 0 ? "+" : "−"}${formatINR(Math.abs(invoice.round_off_paise))}`} />
                <div className="mt-1 flex justify-between border-t border-slate-700 pt-2 text-sm text-white"><span>Total</span><span data-testid="invoice-preview-total">{formatINR(invoice.total_paise)}</span></div>
                <Row label="Paid" value={formatINR(invoice.paid_paise)} />
                <Row label="Balance due" value={formatINR(invoice.total_paise - invoice.paid_paise)} />
              </div>
              <div className="mt-4 rounded-lg border border-slate-800 p-3 text-[11px] text-slate-400" data-testid="invoice-payment-history">{invoice.payments.length ? invoice.payments.map((payment) => <p key={payment.id}>{formatDate(payment.received_on)} · {PAYMENT_LABEL[payment.method] ?? payment.method} · {formatINR(payment.amount_paise)}{SOURCE_LABEL[payment.source ?? "manual"]}</p>) : "No payments recorded."}</div>
              {(invoice.pay_url || invoice.reminder_dates.length > 0) && (
                <div className="mt-3 flex flex-col gap-1.5 text-[11px] text-slate-400" data-testid="invoice-pay-info">
                  {invoice.pay_url && invoice.status !== "paid" && <p className="flex flex-wrap items-center gap-2">Payment page: <a href={invoice.pay_url} target="_blank" rel="noreferrer" className="break-all text-sky-300 hover:text-sky-200" data-testid="invoice-pay-url">{invoice.pay_url}</a><button type="button" onClick={() => copyLink(invoice.pay_url!)} className="text-sky-300 hover:text-sky-200">Copy</button></p>}
                  {invoice.reminder_dates.length > 0 && <p>Reminder emails on your dates: {invoice.reminder_dates.map(formatDate).join(", ")}</p>}
                </div>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreateInvoiceDialog({ open, onOpenChange, today }: { open: boolean; onOpenChange: (v: boolean) => void; today: string }) {
  const { data: customers = [] } = useCustomers();
  const qc = useQueryClient();
  const [customerId, setCustomerId] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => [newDraftLine()]);
  const customerOptions = useMemo(
    () => customers.filter((c) => c.segment !== "inactive").map((c) => ({ value: c.id, label: c.name })),
    [customers],
  );
  const [dueDate, setDueDate] = useState("");
  const [reminderDates, setReminderDates] = useState<string[]>([]);
  const [error, setError] = useState("");
  const parsed = lines.map((l) => ({
    description: l.description,
    sac: l.sac,
    qty: Number(l.qty) || 0,
    rate_paise: rupeesToPaise(l.rate),
    gst_rate: Number(l.gst) || 0,
  }));
  const save = useMutation({
    mutationFn: (body: InvoiceCreateIn) => apiPost<InvoiceOut>("/finance/invoices", body),
    onSuccess: (invoice) => { qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Draft invoice created", { description: invoice.number }); onOpenChange(false); setCustomerId(""); setDueDate(""); setReminderDates([]); setLines([newDraftLine()]); },
  });
  const upd = (i: number, k: Exclude<keyof DraftLine, "id">, v: string) => setLines((ls) => ls.map((line, index) => (index === i ? { ...line, [k]: v } : line)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!customerId) return setError("Choose a customer");
    if (!dueDate) return setError("Choose a due date");
    if (parsed.some((l) => !l.description.trim() || l.qty <= 0 || l.rate_paise <= 0)) return setError("Each line needs a description, quantity and rate");
    setError("");
    save.mutate({ customer_id: customerId, issue_date: today, due_date: dueDate, lines: parsed, reminder_dates: [...new Set(reminderDates.filter(Boolean))].sort() });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-slate-800 bg-[#0F172A] sm:max-w-2xl" data-testid="create-invoice-dialog">
        <DialogHeader>
          <DialogTitle className="text-slate-50">Create invoice</DialogTitle>
          <DialogDescription>Totals, GST and invoice numbering are calculated securely on the server.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4" data-testid="create-invoice-form">
          <Field label="Customer" htmlFor="inv-customer">
            <SimpleSelect id="inv-customer" value={customerId} onChange={setCustomerId} options={customerOptions} placeholder="Choose customer" testId="invoice-customer-select" />
          </Field>
          <Field label="Due date" htmlFor="inv-due">
            <input id="inv-due" type="date" min={today} value={dueDate} onChange={(event) => setDueDate(event.target.value)} className={cn(inputCls, "[color-scheme:dark]")} data-testid="invoice-due-date-input" />
          </Field>
          <Field label="Remind the customer on (optional)" htmlFor="reminder-dates-0" hint="Up to 5 dates. Reminder emails go out at 9:00 AM IST on these days instead of the standard schedule, each with a link to pay.">
            <ReminderDatesInput dates={reminderDates} onChange={setReminderDates} min={today} testId="invoice-reminder-dates" />
          </Field>
          <div className="flex flex-col gap-3">
            {lines.map((l, i) => (
              <div key={l.id} className="grid grid-cols-6 gap-2 rounded-lg border border-slate-800 p-3 sm:grid-cols-12" data-testid={`invoice-line-${i}`}>
                <input className={cn(inputCls, "col-span-6 sm:col-span-5")} placeholder="Description" value={l.description} onChange={(e) => upd(i, "description", e.target.value)} data-testid={`invoice-line-${i}-description`} />
                <input className={cn(inputCls, "col-span-2 font-mono sm:col-span-2")} placeholder="SAC" value={l.sac} onChange={(e) => upd(i, "sac", e.target.value)} data-testid={`invoice-line-${i}-sac`} />
                <input className={cn(inputCls, "col-span-1 font-mono sm:col-span-1")} inputMode="numeric" placeholder="Qty" value={l.qty} onChange={(e) => upd(i, "qty", e.target.value)} data-testid={`invoice-line-${i}-qty`} />
                <input className={cn(inputCls, "col-span-3 font-mono sm:col-span-2")} inputMode="decimal" placeholder="Rate ₹" value={l.rate} onChange={(e) => upd(i, "rate", e.target.value)} data-testid={`invoice-line-${i}-rate`} />
                <div className="col-span-6 flex gap-2 sm:col-span-2">
                  <SimpleSelect value={l.gst} onChange={(v) => upd(i, "gst", v)} options={GST_OPTIONS} testId={`invoice-line-${i}-gst`} />
                  {lines.length > 1 && (
                    <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="grid size-10 shrink-0 place-items-center rounded-lg border border-slate-800 text-slate-500 hover:text-red-300" data-testid={`invoice-line-${i}-remove`} aria-label="Remove line">
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="self-start gap-1.5" onClick={() => setLines((ls) => [...ls, newDraftLine()])} data-testid="invoice-add-line">
              <Plus className="size-3.5" /> Add line
            </Button>
          </div>
          {error && <p className="text-xs text-red-300" data-testid="create-invoice-error">{error}</p>}
          {save.isError && <p className="text-xs text-red-300" data-testid="create-invoice-server-error">{errorMessage(save.error)}</p>}
          <DialogFooter className="bg-transparent">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="create-invoice-cancel">Cancel</Button>
            <Button type="submit" disabled={save.isPending} className="bg-sky-500 text-[#0B0F19] hover:bg-sky-400" data-testid="create-invoice-submit">{save.isPending ? "Creating…" : "Create draft"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PaymentDialog({ invoice, onClose, today }: { invoice: InvoiceOut | null; onClose: () => void; today: string }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<ManualPaymentMethod>("upi");
  const [receivedOn, setReceivedOn] = useState(today);
  const [note, setNote] = useState("");
  const save = useMutation({ mutationFn: (body: PaymentIn) => apiPost<InvoiceOut>(`/finance/invoices/${invoice?.id}/payments`, body), onSuccess: (updated) => { qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Payment recorded", { description: `${updated.number} is now ${updated.status}` }); onClose(); setAmount(""); setNote(""); } });
  if (!invoice) return null;
  const remaining = invoice.total_paise - invoice.paid_paise;
  const submit = (event: FormEvent) => { event.preventDefault(); const amount_paise = rupeesToPaise(amount); if (!amount_paise || amount_paise > remaining) return; save.mutate({ amount_paise, method, received_on: receivedOn, note }); };
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent className="border-slate-800 bg-[#0F172A]" data-testid="payment-dialog"><DialogHeader><DialogTitle className="text-slate-50">Record payment</DialogTitle><DialogDescription>{invoice.number} · balance {formatINR(remaining)}</DialogDescription></DialogHeader><form onSubmit={submit} className="flex flex-col gap-4"><Field label="Amount received (₹)" htmlFor="payment-amount"><input id="payment-amount" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" className={inputCls} data-testid="payment-amount-input" /></Field><Field label="Method" htmlFor="payment-method"><SimpleSelect id="payment-method" value={method} onChange={(value) => setMethod(value as ManualPaymentMethod)} options={PAYMENT_OPTIONS} testId="payment-method-select" /></Field><Field label="Received on" htmlFor="payment-date"><input id="payment-date" type="date" value={receivedOn} onChange={(event) => setReceivedOn(event.target.value)} className={cn(inputCls, "[color-scheme:dark]")} data-testid="payment-date-input" /></Field><Field label="Note (optional)" htmlFor="payment-note"><input id="payment-note" value={note} onChange={(event) => setNote(event.target.value)} className={inputCls} data-testid="payment-note-input" /></Field>{save.isError && <p className="text-xs text-red-300" data-testid="payment-server-error">{errorMessage(save.error)}</p>}<DialogFooter className="bg-transparent"><Button type="button" variant="outline" onClick={onClose} data-testid="payment-cancel">Cancel</Button><Button type="submit" disabled={save.isPending || !amount} className="bg-emerald-400 text-[#0B0F19] hover:bg-emerald-300" data-testid="payment-submit">{save.isPending ? "Saving…" : "Record payment"}</Button></DialogFooter></form></DialogContent></Dialog>;
}

function ExpenseDialog({ open, onOpenChange, today }: { open: boolean; onOpenChange: (open: boolean) => void; today: string }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ date: today, category: "Software", vendor: "", amount: "", gst: "", method: "UPI" as ExpenseMethod, note: "" });
  const [error, setError] = useState("");
  const save = useMutation({ mutationFn: (body: ExpenseIn) => apiPost<ExpenseOut>("/finance/expenses", body), onSuccess: (expense) => { qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Expense saved", { description: expense.vendor }); onOpenChange(false); setForm({ date: today, category: "Software", vendor: "", amount: "", gst: "", method: "UPI", note: "" }); } });
  const set = (key: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent) => { event.preventDefault(); const amount_paise = rupeesToPaise(form.amount); const gst_paise = form.gst ? rupeesToPaise(form.gst) : 0; if (!form.vendor.trim() || amount_paise < 1) return setError("Vendor and a valid amount are required"); if (gst_paise > amount_paise) return setError("GST cannot exceed the total expense"); setError(""); save.mutate({ date: form.date, category: form.category, vendor: form.vendor.trim(), amount_paise, gst_paise, method: form.method, note: form.note.trim() }); };
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="border-slate-800 bg-[#0F172A]" data-testid="expense-dialog"><DialogHeader><DialogTitle className="text-slate-50">Add expense</DialogTitle><DialogDescription>Expenses remain scoped to this business and are included in your cash summary.</DialogDescription></DialogHeader><form onSubmit={submit} className="grid gap-4 sm:grid-cols-2"><Field label="Vendor" htmlFor="expense-vendor" error={error}><input id="expense-vendor" value={form.vendor} onChange={(event) => set("vendor")(event.target.value)} className={inputCls} data-testid="expense-vendor-input" /></Field><Field label="Category" htmlFor="expense-category"><SimpleSelect id="expense-category" value={form.category} onChange={set("category")} options={EXPENSE_CATEGORIES} testId="expense-category-select" /></Field><Field label="Amount (₹)" htmlFor="expense-amount"><input id="expense-amount" value={form.amount} onChange={(event) => set("amount")(event.target.value)} inputMode="decimal" className={inputCls} data-testid="expense-amount-input" /></Field><Field label="GST credit (₹, optional)" htmlFor="expense-gst"><input id="expense-gst" value={form.gst} onChange={(event) => set("gst")(event.target.value)} inputMode="decimal" className={inputCls} data-testid="expense-gst-input" /></Field><Field label="Date" htmlFor="expense-date"><input id="expense-date" type="date" value={form.date} onChange={(event) => set("date")(event.target.value)} className={cn(inputCls, "[color-scheme:dark]")} data-testid="expense-date-input" /></Field><Field label="Method" htmlFor="expense-method"><SimpleSelect id="expense-method" value={form.method} onChange={(value) => set("method")(value)} options={EXPENSE_OPTIONS} testId="expense-method-select" /></Field><Field label="Note (optional)" htmlFor="expense-note" className="sm:col-span-2"><input id="expense-note" value={form.note} onChange={(event) => set("note")(event.target.value)} className={inputCls} data-testid="expense-note-input" /></Field>{save.isError && <p className="text-xs text-red-300 sm:col-span-2" data-testid="expense-server-error">{errorMessage(save.error)}</p>}<DialogFooter className="bg-transparent sm:col-span-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="expense-cancel">Cancel</Button><Button type="submit" disabled={save.isPending} className="bg-sky-500 text-[#0B0F19] hover:bg-sky-400" data-testid="expense-submit">{save.isPending ? "Saving…" : "Save expense"}</Button></DialogFooter></form></DialogContent></Dialog>;
}

const FINANCE_TABS = ["invoices", "confirm", "reminders", "expenses", "pnl"] as const;

export default function Finance() {
  const me = useMe().data;
  const invoicesQuery = useInvoices();
  const expensesQuery = useExpenses();
  const summaryQuery = useFinanceSummary();
  const reminderCount = useReminderQueue().data?.items.length ?? 0;
  const claimCount = (usePaymentClaims(me?.user.role !== "staff").data ?? []).filter((c) => c.status === "pending").length;
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const tab = FINANCE_TABS.find((t) => t === requestedTab) ?? "invoices";
  const qc = useQueryClient();
  const [preview, setPreview] = useState<InvoiceOut | null>(null);
  const [payment, setPayment] = useState<InvoiceOut | null>(null);
  const [datesFor, setDatesFor] = useState<InvoiceOut | null>(null);
  const [creating, setCreating] = useState(false);
  const [addingExpense, setAddingExpense] = useState(false);
  const invoices = invoicesQuery.data ?? [];
  const expenses = expensesQuery.data ?? [];
  const summary = summaryQuery.data;
  const overdueInvoiceCount = invoices.filter((invoice) => invoice.status === "overdue").length;
  const markSent = useMutation({ mutationFn: (id: string) => apiPatch<InvoiceOut>(`/finance/invoices/${id}/status`, { status: "sent" }), onSuccess: (invoice) => { qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Invoice marked as sent", { description: invoice.number }); } });
  const deleteExpense = useMutation({ mutationFn: (id: string) => apiDelete<void>(`/finance/expenses/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Expense deleted"); } });
  if (!me) return null;

  return (
    <div>
      <PageHeader
        eyebrow="AI Finance Manager"
        title="Finance"
        description={`Live invoices, payments and expenses for ${me.organization.fy_label}. Totals are server-calculated, never AI-generated.`}
        actions={<div className="flex gap-2"><Button variant="outline" onClick={() => setAddingExpense(true)} data-testid="add-expense-btn"><Plus className="size-4" /> Expense</Button><Button onClick={() => setCreating(true)} data-testid="create-invoice-btn" className="gap-2 bg-sky-500 text-[#0B0F19] hover:bg-sky-400"><FilePlus2 className="size-4" /> Create invoice</Button></div>}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard testId="finance-billed" label="Billed" value={formatINR0(summary?.billed_paise ?? 0)} icon={TrendingUp} hint="Sent and paid invoices" />
        <StatCard testId="finance-outstanding" label="Outstanding receivables" value={formatINR0(summary?.outstanding_paise ?? 0)} icon={Wallet} delta={`${overdueInvoiceCount} overdue invoices`} tone="warn" />
        <StatCard testId="finance-expenses" label="Expenses" value={formatINR0(summary?.expenses_paise ?? 0)} icon={AlertTriangle} tone="down" hint={`Cash balance ${formatINRCompact(summary?.net_cash_paise ?? 0)}`} />
        <StatCard testId="finance-gst" label="GST · output vs input" value={formatINR0((summary?.output_gst_paise ?? 0) - (summary?.input_gst_paise ?? 0))} icon={Landmark} hint={`Out ${formatINRCompact(summary?.output_gst_paise ?? 0)} · ITC ${formatINRCompact(summary?.input_gst_paise ?? 0)}`} />
      </div>

      <Tabs value={tab} onValueChange={(value) => setSearchParams(value === "invoices" ? {} : { tab: String(value) }, { replace: true })} className="mt-6">
        <TabsList className="max-w-full justify-start overflow-x-auto bg-[#111827]" data-testid="finance-tabs">
          <TabsTrigger value="invoices" data-testid="finance-tab-invoices">Invoices</TabsTrigger>
          <TabsTrigger value="confirm" data-testid="finance-tab-confirm">Confirm payments{claimCount > 0 && <span className="ml-1.5 rounded-full bg-emerald-500/15 px-1.5 font-mono text-[10px] text-emerald-300" data-testid="finance-confirm-count">{claimCount}</span>}</TabsTrigger>
          <TabsTrigger value="reminders" data-testid="finance-tab-reminders">Payment reminders{reminderCount > 0 && <span className="ml-1.5 rounded-full bg-red-500/15 px-1.5 font-mono text-[10px] text-red-300" data-testid="finance-reminders-count">{reminderCount}</span>}</TabsTrigger>
          <TabsTrigger value="expenses" data-testid="finance-tab-expenses">Expenses</TabsTrigger>
          <TabsTrigger value="pnl" data-testid="finance-tab-pnl">Profit & loss</TabsTrigger>
        </TabsList>

        <TabsContent value="invoices" className="mt-4">
          <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Panel className="p-0" testId="invoice-list">
              <div className="flex items-center justify-between border-b border-slate-800 p-4"><PanelTitle title="Invoices" sub="Server-numbered and customer-scoped" /><span className="font-mono text-xs text-slate-500" data-testid="invoice-count">{invoices.length} total</span></div>
              <div className="divide-y divide-slate-800/80">
                {invoicesQuery.isPending ? <p className="p-8 text-center text-sm text-slate-500" data-testid="invoices-loading">Loading invoices…</p> : invoices.map((i) => (
                  <div key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap" data-testid={`invoice-row-${i.id}`}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-100">{i.customer_name}</p>
                      <p className="font-mono text-[11px] text-slate-500">{i.number} · {formatDate(i.issue_date)} → {formatDate(i.due_date)}</p>
                    </div>
                    <StatusBadge status={i.status} />
                    <div className="w-32 text-right">
                      <p className="font-mono text-sm text-slate-100">{formatINR(i.total_paise)}</p>
                      {i.paid_paise > 0 && i.paid_paise < i.total_paise && <p className="font-mono text-[10px] text-slate-500">{formatINR(i.total_paise - i.paid_paise)} due</p>}
                    </div>
                    <div className="flex items-center gap-1"><Button variant="ghost" size="icon-sm" onClick={() => setPreview(i)} data-testid={`invoice-preview-button-${i.id}`} aria-label="Preview invoice"><Eye className="size-4" /></Button>{i.status === "draft" && <Button variant="ghost" size="icon-sm" disabled={markSent.isPending} onClick={() => markSent.mutate(i.id)} data-testid={`invoice-send-button-${i.id}`} aria-label="Mark invoice as sent"><Send className="size-4" /></Button>}{i.status !== "draft" && i.status !== "paid" && <Button variant="ghost" size="icon-sm" onClick={() => setPayment(i)} data-testid={`invoice-payment-button-${i.id}`} aria-label="Record payment"><BadgeIndianRupee className="size-4" /></Button>}{i.pay_url && i.status !== "paid" && <Button variant="ghost" size="icon-sm" onClick={() => copyLink(i.pay_url!)} data-testid={`invoice-copy-link-${i.id}`} aria-label="Copy payment link" title="Copy payment link"><Link2 className="size-4" /></Button>}{i.status !== "draft" && i.status !== "paid" && <Button variant="ghost" size="icon-sm" onClick={() => setDatesFor(i)} data-testid={`invoice-reminder-dates-${i.id}`} aria-label="Choose reminder dates" title={i.reminder_dates.length ? `Reminders on ${i.reminder_dates.map(formatDate).join(", ")}` : "Choose reminder dates"}><CalendarClock className={cn("size-4", i.reminder_dates.length > 0 && "text-sky-300")} /></Button>}</div>
                  </div>
                ))}
                {!invoicesQuery.isPending && invoices.length === 0 && <p className="p-8 text-center text-sm text-slate-500" data-testid="invoice-list-empty">Create your first invoice to start tracking revenue.</p>}
              </div>
            </Panel>
            <Panel testId="finance-cash-summary">
              <PanelTitle title="Cash position" sub={`As of ${formatDate(summary?.as_of ?? me.today)}`} />
              <div className="flex flex-col gap-3 font-mono text-sm"><Row label="Payments collected" value={formatINR(summary?.collected_paise ?? 0)} /><Row label="Outstanding" value={formatINR(summary?.outstanding_paise ?? 0)} /><Row label="Overdue" value={formatINR(summary?.overdue_paise ?? 0)} /><Row label="Expenses recorded" value={formatINR(summary?.expenses_paise ?? 0)} /><div className="flex justify-between border-t border-slate-700 pt-3 text-white"><span>Net cash</span><span data-testid="finance-net-cash">{formatINR(summary?.net_cash_paise ?? 0)}</span></div></div>
              <p className="mt-5 text-xs text-slate-500">GST is calculated only when your business profile includes a GSTIN.</p>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="confirm" className="mt-4"><PaymentClaims /></TabsContent>

        <TabsContent value="reminders" className="mt-4">
          <PaymentReminders onRecordPayment={(id) => setPayment(invoices.find((invoice) => invoice.id === id) ?? null)} />
        </TabsContent>

        <TabsContent value="expenses" className="mt-4">
          <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
            <Panel className="p-0" testId="expense-list">
              <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3"><p className="text-sm font-medium text-slate-100">Recorded expenses</p><Button variant="outline" size="sm" data-testid="expense-add-inline" onClick={() => setAddingExpense(true)}>Add expense</Button></div>
              <div className="divide-y divide-slate-800/80">
                {expensesQuery.isPending ? <p className="p-8 text-center text-sm text-slate-500" data-testid="expenses-loading">Loading expenses…</p> : expenses.map((e) => (
                  <div key={e.id} className="flex items-center gap-3 px-4 py-3" data-testid={`expense-row-${e.id}`}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-100">{e.vendor}</p>
                      <p className="text-[11px] text-slate-500">{formatDate(e.date)} · {e.category} · {e.method}{e.source === "online" && <span className="ml-1.5 rounded border border-sky-500/30 px-1 text-[10px] text-sky-300" data-testid={`expense-auto-${e.id}`}>Auto</span>}</p>
                    </div>
                    <div className="flex items-center gap-2 text-right">
                      <div>
                      <p className="font-mono text-sm text-slate-100">{formatINR(e.amount_paise)}</p>
                      {e.gst_paise > 0 && <p className="font-mono text-[10px] text-slate-500">GST {formatINR(e.gst_paise)}</p>}
                      </div>
                      <Button variant="ghost" size="icon-sm" disabled={deleteExpense.isPending} onClick={() => deleteExpense.mutate(e.id)} aria-label="Delete expense" data-testid={`expense-delete-${e.id}`}><Trash2 className="size-4 text-red-300" /></Button>
                    </div>
                  </div>
                ))}
                {!expensesQuery.isPending && expenses.length === 0 && <p className="p-8 text-center text-sm text-slate-500" data-testid="expense-list-empty">No expenses recorded yet.</p>}
              </div>
            </Panel>
            <Panel testId="expense-guidance">
              <PanelTitle title="Expense records" sub="Ready for reporting" />
              <p className="text-sm leading-relaxed text-slate-400">Capture supplier, category, payment method and eligible GST credit now. Phase 6 reporting will build directly on these tenant-isolated records.</p>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="pnl" className="mt-4"><Panel testId="pnl-summary"><PanelTitle title={`Cash summary · ${me.organization.fy_label}`} sub="Live cash movement from payment and expense records" /><div className="grid gap-4 sm:grid-cols-3"><div><p className="text-xs text-slate-500">Collected</p><p className="mt-1 font-mono text-xl text-sky-300">{formatINR(summary?.collected_paise ?? 0)}</p></div><div><p className="text-xs text-slate-500">Expenses</p><p className="mt-1 font-mono text-xl text-red-300">{formatINR(summary?.expenses_paise ?? 0)}</p></div><div><p className="text-xs text-slate-500">Net cash</p><p className="mt-1 font-mono text-xl text-emerald-300">{formatINR(summary?.net_cash_paise ?? 0)}</p></div></div><p className="mt-5 text-xs text-slate-500">This is a cash summary, not a statutory profit-and-loss statement.</p></Panel></TabsContent>
      </Tabs>

      <InvoicePreview invoice={preview} onClose={() => setPreview(null)} />
      <CreateInvoiceDialog open={creating} onOpenChange={setCreating} today={me.today} />
      <PaymentDialog invoice={payment} onClose={() => setPayment(null)} today={me.today} />
      {datesFor && <ReminderDatesDialog key={datesFor.id} invoice={datesFor} today={me.today} onClose={() => setDatesFor(null)} />}
      <ExpenseDialog open={addingExpense} onOpenChange={setAddingExpense} today={me.today} />
    </div>
  );
}
