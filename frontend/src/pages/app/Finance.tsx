import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { FilePlus2, Eye, Plus, Trash2, TrendingUp, Wallet, AlertTriangle, Landmark, BadgeIndianRupee, Send, Link2, CalendarClock, Workflow } from "lucide-react";
import { toast } from "sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader, Panel, PanelTitle, StatusBadge } from "@/components/common";
import { StatCard } from "@/components/StatCard";
import { Field, SimpleSelect, inputCls } from "@/components/fields";
import { apiDelete, apiPatch, apiPost } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { Link, useSearchParams } from "react-router-dom";
import { PaymentReminders } from "@/components/finance/PaymentReminders";
import { PaymentClaims } from "@/components/finance/PaymentClaims";
import { ReminderDatesDialog } from "@/components/finance/ReminderDates";
import { CreateInvoiceDialog } from "@/components/finance/CreateInvoice";
import { PaidCelebration } from "@/components/motion/PaidCelebration";
import { celebratesPayments, preloadPaidScene } from "@/components/motion/paid-moment";
import type { PaidMoment } from "@/components/motion/paid-moment";
import { usePaymentClaims } from "@/lib/payments";
import { FINANCE_KEY, useExpenses, useFinanceSummary, useInvoices, useReminderQueue } from "@/lib/finance";
import type { ExpenseIn, ExpenseMethod, ExpenseOut, InvoiceOut, ManualPaymentMethod, PaymentIn, PaymentOut } from "@/lib/finance";
import { formatDate, formatINR, formatINR0, formatINRCompact } from "@/lib/format";
import { cn } from "@/lib/utils";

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
  return <div className="flex justify-between text-neutral-600"><span>{label}</span><span className="text-neutral-800">{value}</span></div>;
}

function InvoicePreview({ invoice, onClose }: { invoice: InvoiceOut | null; onClose: () => void }) {
  return (
    <Dialog open={!!invoice} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-neutral-200 bg-sunken sm:max-w-2xl" data-testid="invoice-preview-dialog">
        {invoice && (
          <>
            <DialogHeader>
              <DialogTitle className="text-neutral-950">Tax invoice preview</DialogTitle>
              <DialogDescription>Sample invoice · GST layout · e-invoice IRN/QR slots reserved for a later phase</DialogDescription>
            </DialogHeader>
            <div className="rounded-xl border border-neutral-300 bg-canvas p-5 text-sm" data-testid="invoice-preview-document">
              <div className="flex flex-col justify-between gap-4 border-b border-neutral-200 pb-4 sm:flex-row">
                <div>
                  <p className="font-heading text-lg font-semibold text-neutral-900">Invoice</p>
                  <p className="mt-1 tabular-nums text-xs text-neutral-600">{invoice.gst_enabled ? `GSTIN ${invoice.seller_gstin}` : "Non-GST business profile"}</p>
                </div>
                <div className="sm:text-right">
                  <p className="eyebrow">{invoice.gst_enabled ? "Tax invoice" : "Invoice"}</p>
                  <p className="tabular-nums text-sm text-brand-700" data-testid="invoice-preview-number">{invoice.number}</p>
                  <p className="text-xs text-neutral-600">Date {formatDate(invoice.issue_date)} · Due {formatDate(invoice.due_date)}</p>
                  <div className="mt-1"><StatusBadge status={invoice.status} /></div>
                </div>
              </div>
              <div className="grid gap-4 border-b border-neutral-200 py-4 sm:grid-cols-2">
                <div>
                  <p className="eyebrow mb-1">Bill to</p>
                  <p className="text-neutral-900">{invoice.customer_name}</p>
                  <p className="tabular-nums text-xs text-neutral-600">GSTIN {invoice.customer_gstin ?? "Unregistered"}</p>
                </div>
                <div className="sm:text-right">
                  <p className="eyebrow mb-1">Place of supply</p>
                  <p className="text-neutral-900">State code {invoice.customer_state_code}</p>
                  <p className="text-xs text-neutral-600">{invoice.intra_state ? "Intra-state · CGST + SGST" : "Inter-state · IGST"}</p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-xs">
                  <thead>
                    <tr className="text-left text-neutral-500">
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
                      <tr key={`${l.sac}-${l.description}`} className="border-t border-neutral-200/70 text-neutral-700">
                        <td className="py-2">{l.description}</td>
                        <td className="py-2 tabular-nums">{l.sac}</td>
                        <td className="py-2 text-right tabular-nums">{l.qty}</td>
                        <td className="py-2 text-right tabular-nums">{formatINR(l.rate_paise)}</td>
                        <td className="py-2 text-right tabular-nums">{l.gst_rate}%</td>
                        <td className="py-2 text-right tabular-nums">{formatINR(l.taxable_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="ml-auto mt-4 flex max-w-xs flex-col gap-1.5 border-t border-neutral-200 pt-4 tabular-nums text-xs" data-testid="invoice-preview-totals">
                <Row label="Taxable value" value={formatINR(invoice.subtotal_paise)} />
                {invoice.intra_state ? (
                  <>
                    <Row label="CGST" value={formatINR(invoice.cgst_paise)} />
                    <Row label="SGST" value={formatINR(invoice.sgst_paise)} />
                  </>
                ) : <Row label="IGST" value={formatINR(invoice.igst_paise)} />}
                <Row label="Round-off" value={`${invoice.round_off_paise >= 0 ? "+" : "−"}${formatINR(Math.abs(invoice.round_off_paise))}`} />
                <div className="mt-1 flex justify-between border-t border-neutral-300 pt-2 text-sm text-neutral-900"><span>Total</span><span data-testid="invoice-preview-total">{formatINR(invoice.total_paise)}</span></div>
                <Row label="Paid" value={formatINR(invoice.paid_paise)} />
                <Row label="Balance due" value={formatINR(invoice.total_paise - invoice.paid_paise)} />
              </div>
              <div className="mt-4 rounded-lg border border-neutral-200 p-3 text-xs text-neutral-600" data-testid="invoice-payment-history">{invoice.payments.length ? invoice.payments.map((payment) => <p key={payment.id}>{formatDate(payment.received_on)} · {PAYMENT_LABEL[payment.method] ?? payment.method} · {formatINR(payment.amount_paise)}{SOURCE_LABEL[payment.source ?? "manual"]}</p>) : "No payments recorded."}</div>
              {(invoice.pay_url || invoice.reminder_dates.length > 0) && (
                <div className="mt-3 flex flex-col gap-1.5 text-xs text-neutral-600" data-testid="invoice-pay-info">
                  {invoice.pay_url && invoice.status !== "paid" && <p className="flex flex-wrap items-center gap-2">Payment page: <a href={invoice.pay_url} target="_blank" rel="noreferrer" className="break-all text-brand-700 hover:text-brand-800" data-testid="invoice-pay-url">{invoice.pay_url}</a><button type="button" onClick={() => copyLink(invoice.pay_url!)} className="text-brand-700 hover:text-brand-800">Copy</button></p>}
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

function PaymentDialog({ invoice, onClose, today, business, onPaid }: { invoice: InvoiceOut | null; onClose: () => void; today: string; business: string; onPaid: (moment: PaidMoment) => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<ManualPaymentMethod>("upi");
  const [receivedOn, setReceivedOn] = useState(today);
  const [note, setNote] = useState("");
  const save = useMutation({ mutationFn: (body: PaymentIn) => apiPost<InvoiceOut>(`/finance/invoices/${invoice?.id}/payments`, body), onSuccess: (updated, body) => {
    qc.invalidateQueries({ queryKey: FINANCE_KEY });
    // The invoice turns over to paid and a 3D rupee rises; without motion (or on Data Saver) it's the usual toast.
    if (celebratesPayments()) onPaid({ invoice: updated, amountPaise: body.amount_paise, method: PAYMENT_LABEL[body.method] ?? body.method, receivedOn: body.received_on, business });
    else toast.success("Payment recorded", { description: `${updated.number} is now ${updated.status}` });
    onClose(); setAmount(""); setNote("");
  } });
  useEffect(() => { if (invoice) preloadPaidScene(); }, [invoice]);
  if (!invoice) return null;
  const remaining = invoice.total_paise - invoice.paid_paise;
  const submit = (event: FormEvent) => { event.preventDefault(); const amount_paise = rupeesToPaise(amount); if (!amount_paise || amount_paise > remaining) return; save.mutate({ amount_paise, method, received_on: receivedOn, note }); };
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent className="border-neutral-200 bg-sunken" data-testid="payment-dialog"><DialogHeader><DialogTitle className="text-neutral-950">Record payment</DialogTitle><DialogDescription>{invoice.number} · balance {formatINR(remaining)}</DialogDescription></DialogHeader><form onSubmit={submit} className="flex flex-col gap-4"><Field label="Amount received (₹)" htmlFor="payment-amount"><input id="payment-amount" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" className={inputCls} data-testid="payment-amount-input" /></Field><Field label="Method" htmlFor="payment-method"><SimpleSelect id="payment-method" value={method} onChange={(value) => setMethod(value as ManualPaymentMethod)} options={PAYMENT_OPTIONS} testId="payment-method-select" /></Field><Field label="Received on" htmlFor="payment-date"><input id="payment-date" type="date" value={receivedOn} onChange={(event) => setReceivedOn(event.target.value)} className={cn(inputCls, "[color-scheme:dark]")} data-testid="payment-date-input" /></Field><Field label="Note (optional)" htmlFor="payment-note"><input id="payment-note" value={note} onChange={(event) => setNote(event.target.value)} className={inputCls} data-testid="payment-note-input" /></Field>{save.isError && <p className="text-xs text-red-700" data-testid="payment-server-error">{errorMessage(save.error)}</p>}<DialogFooter className="bg-transparent"><Button type="button" variant="outline" onClick={onClose} data-testid="payment-cancel">Cancel</Button><Button type="submit" disabled={save.isPending || !amount} className="bg-emerald-600 text-white hover:bg-emerald-700" data-testid="payment-submit">{save.isPending ? "Saving…" : "Record payment"}</Button></DialogFooter></form></DialogContent></Dialog>;
}

function ExpenseDialog({ open, onOpenChange, today }: { open: boolean; onOpenChange: (open: boolean) => void; today: string }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ date: today, category: "Software", vendor: "", amount: "", gst: "", method: "UPI" as ExpenseMethod, note: "" });
  const [error, setError] = useState("");
  const save = useMutation({ mutationFn: (body: ExpenseIn) => apiPost<ExpenseOut>("/finance/expenses", body), onSuccess: (expense) => { qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Expense saved", { description: expense.vendor }); onOpenChange(false); setForm({ date: today, category: "Software", vendor: "", amount: "", gst: "", method: "UPI", note: "" }); } });
  const set = (key: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent) => { event.preventDefault(); const amount_paise = rupeesToPaise(form.amount); const gst_paise = form.gst ? rupeesToPaise(form.gst) : 0; if (!form.vendor.trim() || amount_paise < 1) return setError("Vendor and a valid amount are required"); if (gst_paise > amount_paise) return setError("GST cannot exceed the total expense"); setError(""); save.mutate({ date: form.date, category: form.category, vendor: form.vendor.trim(), amount_paise, gst_paise, method: form.method, note: form.note.trim() }); };
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="border-neutral-200 bg-sunken" data-testid="expense-dialog"><DialogHeader><DialogTitle className="text-neutral-950">Add expense</DialogTitle><DialogDescription>Expenses remain scoped to this business and are included in your cash summary.</DialogDescription></DialogHeader><form onSubmit={submit} className="grid gap-4 sm:grid-cols-2"><Field label="Vendor" htmlFor="expense-vendor" error={error}><input id="expense-vendor" value={form.vendor} onChange={(event) => set("vendor")(event.target.value)} className={inputCls} data-testid="expense-vendor-input" /></Field><Field label="Category" htmlFor="expense-category"><SimpleSelect id="expense-category" value={form.category} onChange={set("category")} options={EXPENSE_CATEGORIES} testId="expense-category-select" /></Field><Field label="Amount (₹)" htmlFor="expense-amount"><input id="expense-amount" value={form.amount} onChange={(event) => set("amount")(event.target.value)} inputMode="decimal" className={inputCls} data-testid="expense-amount-input" /></Field><Field label="GST credit (₹, optional)" htmlFor="expense-gst"><input id="expense-gst" value={form.gst} onChange={(event) => set("gst")(event.target.value)} inputMode="decimal" className={inputCls} data-testid="expense-gst-input" /></Field><Field label="Date" htmlFor="expense-date"><input id="expense-date" type="date" value={form.date} onChange={(event) => set("date")(event.target.value)} className={cn(inputCls, "[color-scheme:dark]")} data-testid="expense-date-input" /></Field><Field label="Method" htmlFor="expense-method"><SimpleSelect id="expense-method" value={form.method} onChange={(value) => set("method")(value)} options={EXPENSE_OPTIONS} testId="expense-method-select" /></Field><Field label="Note (optional)" htmlFor="expense-note" className="sm:col-span-2"><input id="expense-note" value={form.note} onChange={(event) => set("note")(event.target.value)} className={inputCls} data-testid="expense-note-input" /></Field>{save.isError && <p className="text-xs text-red-700 sm:col-span-2" data-testid="expense-server-error">{errorMessage(save.error)}</p>}<DialogFooter className="bg-transparent sm:col-span-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="expense-cancel">Cancel</Button><Button type="submit" disabled={save.isPending} className="bg-brand-600 text-white hover:bg-brand-700" data-testid="expense-submit">{save.isPending ? "Saving…" : "Save expense"}</Button></DialogFooter></form></DialogContent></Dialog>;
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
  const [paid, setPaid] = useState<PaidMoment | null>(null);
  const [datesFor, setDatesFor] = useState<InvoiceOut | null>(null);
  // `?new=invoice` (the "New invoice" button on Home) opens the invoice form straight away, once.
  const [creating, setCreating] = useState(() => searchParams.get("new") === "invoice");
  useEffect(() => {
    if (!searchParams.has("new")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("new");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);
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
        title="Finance"
        description={`Live invoices, payments and expenses for ${me.organization.fy_label}. Totals are server-calculated, never AI-generated.`}
        actions={<div className="flex flex-wrap gap-2"><Link to="/app/automations" className={cn(buttonVariants({ variant: "ghost" }), "text-neutral-700")} data-testid="finance-automations-link"><Workflow className="size-4" /> Automations</Link><Button variant="outline" onClick={() => setAddingExpense(true)} data-testid="add-expense-btn"><Plus className="size-4" /> Expense</Button><Button onClick={() => setCreating(true)} data-testid="create-invoice-btn" className="gap-2 bg-brand-600 text-white hover:bg-brand-700"><FilePlus2 className="size-4" /> Create invoice</Button></div>}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard testId="finance-billed" label="Billed" value={formatINR0(summary?.billed_paise ?? 0)} icon={TrendingUp} hint="Sent and paid invoices" />
        <StatCard testId="finance-outstanding" label="Outstanding receivables" value={formatINR0(summary?.outstanding_paise ?? 0)} icon={Wallet} delta={`${overdueInvoiceCount} overdue invoices`} tone="warn" />
        <StatCard testId="finance-expenses" label="Expenses" value={formatINR0(summary?.expenses_paise ?? 0)} icon={AlertTriangle} tone="down" hint={`Cash balance ${formatINRCompact(summary?.net_cash_paise ?? 0)}`} />
        <StatCard testId="finance-gst" label="GST · output vs input" value={formatINR0((summary?.output_gst_paise ?? 0) - (summary?.input_gst_paise ?? 0))} icon={Landmark} hint={`Out ${formatINRCompact(summary?.output_gst_paise ?? 0)} · ITC ${formatINRCompact(summary?.input_gst_paise ?? 0)}`} />
      </div>

      <Tabs value={tab} onValueChange={(value) => setSearchParams(value === "invoices" ? {} : { tab: String(value) }, { replace: true })} className="mt-6">
        <TabsList className="max-w-full justify-start overflow-x-auto bg-surface" data-testid="finance-tabs">
          <TabsTrigger value="invoices" data-testid="finance-tab-invoices">Invoices</TabsTrigger>
          <TabsTrigger value="confirm" data-testid="finance-tab-confirm">Confirm payments{claimCount > 0 && <span className="ml-1.5 rounded-full bg-emerald-500/15 px-1.5 tabular-nums text-xs text-emerald-700" data-testid="finance-confirm-count">{claimCount}</span>}</TabsTrigger>
          <TabsTrigger value="reminders" data-testid="finance-tab-reminders">Payment reminders{reminderCount > 0 && <span className="ml-1.5 rounded-full bg-red-500/15 px-1.5 tabular-nums text-xs text-red-700" data-testid="finance-reminders-count">{reminderCount}</span>}</TabsTrigger>
          <TabsTrigger value="expenses" data-testid="finance-tab-expenses">Expenses</TabsTrigger>
          <TabsTrigger value="pnl" data-testid="finance-tab-pnl">Profit & loss</TabsTrigger>
        </TabsList>

        <TabsContent value="invoices" className="mt-4">
          <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Panel className="p-0" testId="invoice-list">
              <div className="flex items-center justify-between border-b border-neutral-200 p-4"><PanelTitle title="Invoices" sub="Server-numbered and customer-scoped" /><span className="tabular-nums text-xs text-neutral-500" data-testid="invoice-count">{invoices.length} total</span></div>
              <div className="divide-y divide-neutral-200/80">
                {invoicesQuery.isPending ? <p className="p-8 text-center text-sm text-neutral-500" data-testid="invoices-loading">Loading invoices…</p> : invoices.map((i) => (
                  <div key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap" data-testid={`invoice-row-${i.id}`}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-neutral-900">{i.customer_name}</p>
                      <p className="tabular-nums text-xs text-neutral-500">{i.number} · {formatDate(i.issue_date)} → {formatDate(i.due_date)}</p>
                    </div>
                    <StatusBadge status={i.status} />
                    <div className="w-32 text-right">
                      <p className="tabular-nums text-sm text-neutral-900">{formatINR(i.total_paise)}</p>
                      {i.paid_paise > 0 && i.paid_paise < i.total_paise && <p className="tabular-nums text-xs text-neutral-500">{formatINR(i.total_paise - i.paid_paise)} due</p>}
                    </div>
                    <div className="flex items-center gap-1"><Button variant="ghost" size="icon-sm" onClick={() => setPreview(i)} data-testid={`invoice-preview-button-${i.id}`} aria-label="Preview invoice"><Eye className="size-4" /></Button>{i.status === "draft" && <Button variant="ghost" size="icon-sm" disabled={markSent.isPending} onClick={() => markSent.mutate(i.id)} data-testid={`invoice-send-button-${i.id}`} aria-label="Mark invoice as sent"><Send className="size-4" /></Button>}{i.status !== "draft" && i.status !== "paid" && <Button variant="ghost" size="icon-sm" onClick={() => setPayment(i)} data-testid={`invoice-payment-button-${i.id}`} aria-label="Record payment"><BadgeIndianRupee className="size-4" /></Button>}{i.pay_url && i.status !== "paid" && <Button variant="ghost" size="icon-sm" onClick={() => copyLink(i.pay_url!)} data-testid={`invoice-copy-link-${i.id}`} aria-label="Copy payment link" title="Copy payment link"><Link2 className="size-4" /></Button>}{i.status !== "draft" && i.status !== "paid" && <Button variant="ghost" size="icon-sm" onClick={() => setDatesFor(i)} data-testid={`invoice-reminder-dates-${i.id}`} aria-label="Choose reminder dates" title={i.reminder_dates.length ? `Reminders on ${i.reminder_dates.map(formatDate).join(", ")}` : "Choose reminder dates"}><CalendarClock className={cn("size-4", i.reminder_dates.length > 0 && "text-brand-700")} /></Button>}</div>
                  </div>
                ))}
                {!invoicesQuery.isPending && invoices.length === 0 && <p className="p-8 text-center text-sm text-neutral-500" data-testid="invoice-list-empty">Create your first invoice to start tracking revenue.</p>}
              </div>
            </Panel>
            <Panel testId="finance-cash-summary">
              <PanelTitle title="Cash position" sub={`As of ${formatDate(summary?.as_of ?? me.today)}`} />
              <div className="flex flex-col gap-3 tabular-nums text-sm"><Row label="Payments collected" value={formatINR(summary?.collected_paise ?? 0)} /><Row label="Outstanding" value={formatINR(summary?.outstanding_paise ?? 0)} /><Row label="Overdue" value={formatINR(summary?.overdue_paise ?? 0)} /><Row label="Expenses recorded" value={formatINR(summary?.expenses_paise ?? 0)} /><div className="flex justify-between border-t border-neutral-300 pt-3 text-neutral-900"><span>Net cash</span><span data-testid="finance-net-cash">{formatINR(summary?.net_cash_paise ?? 0)}</span></div></div>
              <p className="mt-5 text-xs text-neutral-500">GST is calculated only when your business profile includes a GSTIN.</p>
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
              <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3"><p className="text-sm font-medium text-neutral-900">Recorded expenses</p><Button variant="outline" size="sm" data-testid="expense-add-inline" onClick={() => setAddingExpense(true)}>Add expense</Button></div>
              <div className="divide-y divide-neutral-200/80">
                {expensesQuery.isPending ? <p className="p-8 text-center text-sm text-neutral-500" data-testid="expenses-loading">Loading expenses…</p> : expenses.map((e) => (
                  <div key={e.id} className="flex items-center gap-3 px-4 py-3" data-testid={`expense-row-${e.id}`}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-neutral-900">{e.vendor}</p>
                      <p className="text-xs text-neutral-500">{formatDate(e.date)} · {e.category} · {e.method}{e.source === "online" && <span className="ml-1.5 rounded border border-brand-500/30 px-1 text-xs text-brand-700" data-testid={`expense-auto-${e.id}`}>Auto</span>}</p>
                    </div>
                    <div className="flex items-center gap-2 text-right">
                      <div>
                      <p className="tabular-nums text-sm text-neutral-900">{formatINR(e.amount_paise)}</p>
                      {e.gst_paise > 0 && <p className="tabular-nums text-xs text-neutral-500">GST {formatINR(e.gst_paise)}</p>}
                      </div>
                      <Button variant="ghost" size="icon-sm" disabled={deleteExpense.isPending} onClick={() => deleteExpense.mutate(e.id)} aria-label="Delete expense" data-testid={`expense-delete-${e.id}`}><Trash2 className="size-4 text-red-700" /></Button>
                    </div>
                  </div>
                ))}
                {!expensesQuery.isPending && expenses.length === 0 && <p className="p-8 text-center text-sm text-neutral-500" data-testid="expense-list-empty">No expenses recorded yet.</p>}
              </div>
            </Panel>
            <Panel testId="expense-guidance">
              <PanelTitle title="Expense records" sub="Used in your reports" />
              <p className="text-sm leading-relaxed text-neutral-600">Record the supplier, category, payment method and any GST you can claim back. Each expense feeds your cash summary, GST figures and reports.</p>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="pnl" className="mt-4"><Panel testId="pnl-summary"><PanelTitle title={`Cash summary · ${me.organization.fy_label}`} sub="Live cash movement from payment and expense records" /><div className="grid gap-4 sm:grid-cols-3"><div><p className="text-xs text-neutral-500">Collected</p><p className="mt-1 tabular-nums text-xl text-brand-700">{formatINR(summary?.collected_paise ?? 0)}</p></div><div><p className="text-xs text-neutral-500">Expenses</p><p className="mt-1 tabular-nums text-xl text-red-700">{formatINR(summary?.expenses_paise ?? 0)}</p></div><div><p className="text-xs text-neutral-500">Net cash</p><p className="mt-1 tabular-nums text-xl text-emerald-700">{formatINR(summary?.net_cash_paise ?? 0)}</p></div></div><p className="mt-5 text-xs text-neutral-500">This is a cash summary, not a statutory profit-and-loss statement.</p></Panel></TabsContent>
      </Tabs>

      <InvoicePreview invoice={preview} onClose={() => setPreview(null)} />
      <CreateInvoiceDialog open={creating} onOpenChange={setCreating} today={me.today} />
      <PaymentDialog invoice={payment} onClose={() => setPayment(null)} today={me.today} business={me.organization.name} onPaid={setPaid} />
      <PaidCelebration moment={paid} onClose={() => setPaid(null)} />
      {datesFor && <ReminderDatesDialog key={datesFor.id} invoice={datesFor} today={me.today} onClose={() => setDatesFor(null)} />}
      <ExpenseDialog open={addingExpense} onOpenChange={setAddingExpense} today={me.today} />
    </div>
  );
}
