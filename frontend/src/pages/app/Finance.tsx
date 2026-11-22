// Finance, in the Lime Night design: "Invoices and payments". Four money tiles (owed, overdue, due soon, received
// this month), then the tabs; Invoices is a searchable, filterable table (one card per invoice on a phone) with each
// invoice's next step as a button, and the cash position and GST figures below it.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import { Eye, Plus, Trash2, BadgeIndianRupee, Send, Link2, CalendarClock, Workflow, Search, MoreHorizontal } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader, Panel, PanelTitle, StatusBadge } from "@/components/common";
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
import { useAnalyticsSummary } from "@/lib/analytics";
import { FINANCE_KEY, useExpenses, useFinanceSummary, useInvoices, useReminderQueue } from "@/lib/finance";
import type { ExpenseIn, ExpenseMethod, ExpenseOut, InvoiceOut, ManualPaymentMethod, PaymentIn, PaymentOut } from "@/lib/finance";
import { formatDate, formatINR, formatINR0 } from "@/lib/format";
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
  return <div className="flex justify-between gap-3 text-neutral-600"><span>{label}</span><span className="text-neutral-800">{value}</span></div>;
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
                  <p className="text-lg font-semibold text-neutral-900">Invoice</p>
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
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent className="border-neutral-200 bg-sunken" data-testid="payment-dialog"><DialogHeader><DialogTitle className="text-neutral-950">Record payment</DialogTitle><DialogDescription>{invoice.number} · balance {formatINR(remaining)}</DialogDescription></DialogHeader><form onSubmit={submit} className="flex flex-col gap-4"><Field label="Amount received (₹)" htmlFor="payment-amount"><input id="payment-amount" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" className={inputCls} data-testid="payment-amount-input" /></Field><Field label="Method" htmlFor="payment-method"><SimpleSelect id="payment-method" value={method} onChange={(value) => setMethod(value as ManualPaymentMethod)} options={PAYMENT_OPTIONS} testId="payment-method-select" /></Field><Field label="Received on" htmlFor="payment-date"><input id="payment-date" type="date" value={receivedOn} onChange={(event) => setReceivedOn(event.target.value)} className={cn(inputCls, "[color-scheme:dark]")} data-testid="payment-date-input" /></Field><Field label="Note (optional)" htmlFor="payment-note"><input id="payment-note" value={note} onChange={(event) => setNote(event.target.value)} className={inputCls} data-testid="payment-note-input" /></Field>{save.isError && <p className="text-xs text-red-700" data-testid="payment-server-error">{errorMessage(save.error)}</p>}<DialogFooter className="bg-transparent"><Button type="button" variant="outline" onClick={onClose} data-testid="payment-cancel">Cancel</Button><Button type="submit" disabled={save.isPending || !amount} className="bg-emerald-600 text-on-fill hover:bg-emerald-700" data-testid="payment-submit">{save.isPending ? "Saving…" : "Record payment"}</Button></DialogFooter></form></DialogContent></Dialog>;
}

function ExpenseDialog({ open, onOpenChange, today }: { open: boolean; onOpenChange: (open: boolean) => void; today: string }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ date: today, category: "Software", vendor: "", amount: "", gst: "", method: "UPI" as ExpenseMethod, note: "" });
  const [error, setError] = useState("");
  const save = useMutation({ mutationFn: (body: ExpenseIn) => apiPost<ExpenseOut>("/finance/expenses", body), onSuccess: (expense) => { qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Expense saved", { description: expense.vendor }); onOpenChange(false); setForm({ date: today, category: "Software", vendor: "", amount: "", gst: "", method: "UPI", note: "" }); } });
  const set = (key: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent) => { event.preventDefault(); const amount_paise = rupeesToPaise(form.amount); const gst_paise = form.gst ? rupeesToPaise(form.gst) : 0; if (!form.vendor.trim() || amount_paise < 1) return setError("Vendor and a valid amount are required"); if (gst_paise > amount_paise) return setError("GST cannot exceed the total expense"); setError(""); save.mutate({ date: form.date, category: form.category, vendor: form.vendor.trim(), amount_paise, gst_paise, method: form.method, note: form.note.trim() }); };
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="border-neutral-200 bg-sunken" data-testid="expense-dialog"><DialogHeader><DialogTitle className="text-neutral-950">Add expense</DialogTitle><DialogDescription>Expenses remain scoped to this business and are included in your cash summary.</DialogDescription></DialogHeader><form onSubmit={submit} className="grid gap-4 sm:grid-cols-2"><Field label="Vendor" htmlFor="expense-vendor" error={error}><input id="expense-vendor" value={form.vendor} onChange={(event) => set("vendor")(event.target.value)} className={inputCls} data-testid="expense-vendor-input" /></Field><Field label="Category" htmlFor="expense-category"><SimpleSelect id="expense-category" value={form.category} onChange={set("category")} options={EXPENSE_CATEGORIES} testId="expense-category-select" /></Field><Field label="Amount (₹)" htmlFor="expense-amount"><input id="expense-amount" value={form.amount} onChange={(event) => set("amount")(event.target.value)} inputMode="decimal" className={inputCls} data-testid="expense-amount-input" /></Field><Field label="GST credit (₹, optional)" htmlFor="expense-gst"><input id="expense-gst" value={form.gst} onChange={(event) => set("gst")(event.target.value)} inputMode="decimal" className={inputCls} data-testid="expense-gst-input" /></Field><Field label="Date" htmlFor="expense-date"><input id="expense-date" type="date" value={form.date} onChange={(event) => set("date")(event.target.value)} className={cn(inputCls, "[color-scheme:dark]")} data-testid="expense-date-input" /></Field><Field label="Method" htmlFor="expense-method"><SimpleSelect id="expense-method" value={form.method} onChange={(value) => set("method")(value)} options={EXPENSE_OPTIONS} testId="expense-method-select" /></Field><Field label="Note (optional)" htmlFor="expense-note" className="sm:col-span-2"><input id="expense-note" value={form.note} onChange={(event) => set("note")(event.target.value)} className={inputCls} data-testid="expense-note-input" /></Field>{save.isError && <p className="text-xs text-red-700 sm:col-span-2" data-testid="expense-server-error">{errorMessage(save.error)}</p>}<DialogFooter className="bg-transparent sm:col-span-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="expense-cancel">Cancel</Button><Button type="submit" disabled={save.isPending} className="bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="expense-submit">{save.isPending ? "Saving…" : "Save expense"}</Button></DialogFooter></form></DialogContent></Dialog>;
}

const FINANCE_TABS = ["invoices", "confirm", "reminders", "expenses", "pnl"] as const;
// The Lime Night tabs: a line under the row, lime under the one that's open.
// (The line sits inside the tab, so the scrolling tab row on a phone can't clip it.)
const TAB = "h-12 flex-none px-3.5 text-[15px] after:bg-brand-500 group-data-horizontal/tabs:after:bottom-0 data-active:font-semibold data-active:text-neutral-900";

type InvoiceFilter = "all" | "unpaid" | "overdue" | "paid" | "draft";
const FILTERS: { key: InvoiceFilter; label: string }[] = [
  { key: "all", label: "All" }, { key: "unpaid", label: "Unpaid" }, { key: "overdue", label: "Overdue" }, { key: "paid", label: "Paid" }, { key: "draft", label: "Drafts" },
];
const UNPAID = new Set<InvoiceOut["status"]>(["sent", "partial", "overdue"]);
const matchesFilter = (invoice: InvoiceOut, filter: InvoiceFilter) => filter === "all" || (filter === "unpaid" ? UNPAID.has(invoice.status) : invoice.status === filter);

const dayGap = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "18 days late" (coral) or "In 5 days" (amber) under an unpaid invoice's due date. */
function dueNote(invoice: InvoiceOut, today: string): { text: string; late: boolean } | null {
  if (!UNPAID.has(invoice.status)) return null;
  const days = dayGap(today, invoice.due_date);
  if (days < 0) return { text: `${plural(-days, "day", "days")} late`, late: true };
  if (days === 0) return { text: "Due today", late: false };
  if (days <= 7) return { text: `In ${plural(days, "day", "days")}`, late: false };
  return null;
}

/** One short line under the customer's name: where the invoice stands. */
function invoiceNote(invoice: InvoiceOut, claimed: Set<string>): string {
  if (invoice.status === "draft") return "Not sent yet";
  if (claimed.has(invoice.id)) return "Says they've paid · check and confirm";
  if (invoice.status === "paid") {
    const last = invoice.payments[invoice.payments.length - 1];
    return !last ? "Paid" : last.method === "online" ? "Paid online" : `Paid by ${PAYMENT_LABEL[last.method] ?? last.method}`;
  }
  if (invoice.paid_paise > 0) return `${formatINR0(invoice.total_paise - invoice.paid_paise)} still to pay`;
  if (invoice.reminders.length) return plural(invoice.reminders.length, "reminder sent", "reminders sent");
  return "";
}

const WIDE = "(min-width: 768px)";
const subscribeWide = (onChange: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
/** Tablets and desktops get the invoice table; phones get one card per invoice. */
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => true);

/** One of the four money figures at the top. `glow` is the one that matters most; `bad` is the overdue figure. */
function MoneyTile({ label, value, sub, tone, testId }: { label: string; value: string; sub: string; tone?: "glow" | "bad"; testId: string }) {
  return (
    <div className={cn("panel flex min-w-0 flex-col gap-1.5 p-5", tone === "glow" && "glow-card", tone === "bad" && "border-bad-line")} data-testid={testId}>
      <span className="text-sm text-neutral-600">{label}</span>
      <span className={cn("truncate font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] tabular-nums sm:text-3xl", tone === "bad" ? "text-bad" : "text-neutral-900")} data-testid={`${testId}-value`}>{value}</span>
      <span className="text-[13px] text-neutral-500">{sub}</span>
    </div>
  );
}

interface RowActions { onPreview: (invoice: InvoiceOut) => void; onSend: (invoice: InvoiceOut) => void; sending: boolean; onPay: (invoice: InvoiceOut) => void; onDates: (invoice: InvoiceOut) => void }

/** The invoice's next step as one button (send a draft, record a payment, view a paid one), as in the design, and the
 *  other tools (preview, copy the payment link, reminder dates) in the "⋯" menu beside it. */
function InvoiceActions({ invoice: i, actions, start }: { invoice: InvoiceOut; actions: RowActions; start?: boolean }) {
  const open = i.status !== "draft" && i.status !== "paid";
  const link = !!i.pay_url && i.status !== "paid";
  const more = i.status !== "paid" || link || open;
  return (
    <div className={cn("flex items-center gap-1", start ? "justify-start" : "justify-end")}>
      {i.status === "draft" && <Button variant="outline" size="sm" disabled={actions.sending} onClick={() => actions.onSend(i)} data-testid={`invoice-send-button-${i.id}`}><Send className="size-3.5" /> Mark as sent</Button>}
      {open && <Button variant="outline" size="sm" onClick={() => actions.onPay(i)} data-testid={`invoice-payment-button-${i.id}`}><BadgeIndianRupee className="size-3.5" /> Record payment</Button>}
      {i.status === "paid" && <Button variant="outline" size="sm" onClick={() => actions.onPreview(i)} data-testid={`invoice-preview-button-${i.id}`}><Eye className="size-3.5" /> View</Button>}
      {more && (
        <DropdownMenu>
          <DropdownMenuTrigger className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "text-neutral-600")} aria-label={`More for ${i.number}`} data-testid={`invoice-more-${i.id}`}>
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 border-neutral-200 bg-sunken">
            {i.status !== "paid" && <DropdownMenuItem onClick={() => actions.onPreview(i)} data-testid={`invoice-preview-button-${i.id}`}><Eye className="size-4" /> Preview invoice</DropdownMenuItem>}
            {link && <DropdownMenuItem onClick={() => copyLink(i.pay_url!)} data-testid={`invoice-copy-link-${i.id}`}><Link2 className="size-4" /> Copy payment link</DropdownMenuItem>}
            {open && <DropdownMenuItem onClick={() => actions.onDates(i)} data-testid={`invoice-reminder-dates-${i.id}`}><CalendarClock className={cn("size-4", i.reminder_dates.length > 0 && "text-brand-500")} /> {i.reminder_dates.length ? `Reminders on ${i.reminder_dates.map(formatDate).join(", ")}` : "Choose reminder dates"}</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** Every invoice, searchable by customer or number and filterable by state. */
function InvoiceList({ invoices, loading, today, claimed, actions }: { invoices: InvoiceOut[]; loading: boolean; today: string; claimed: Set<string>; actions: RowActions }) {
  const wide = useWide();
  const [filter, setFilter] = useState<InvoiceFilter>("all");
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const rows = invoices.filter((i) => matchesFilter(i, filter) && (!q || i.customer_name.toLowerCase().includes(q) || i.number.toLowerCase().includes(q)));
  const overdue = invoices.filter((i) => i.status === "overdue").length;
  const balance = (i: InvoiceOut) => i.paid_paise > 0 && i.paid_paise < i.total_paise;
  return (
    <section className="panel overflow-hidden p-0" data-testid="invoice-list">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-neutral-200 p-4 sm:px-5">
        <form role="search" onSubmit={(e) => e.preventDefault()} className="relative min-w-[13rem] flex-1 sm:max-w-sm">
          <label htmlFor="invoice-search" className="sr-only">Search invoices</label>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-neutral-500" aria-hidden="true" />
          <input
            id="invoice-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Customer or invoice number" data-testid="invoice-search"
            className="h-11 w-full rounded-xl border border-neutral-200 bg-sunken pl-11 pr-3 text-[15px] text-neutral-900 outline-none transition-[border-color,box-shadow] duration-200 placeholder:text-neutral-500 focus:border-brand-500 focus:shadow-[0_0_0_3px_rgb(198_255_53/0.14)]"
          />
        </form>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} data-testid={`invoice-filter-${f.key}`}
              className={cn("h-10 rounded-full border px-3.5 text-sm transition-colors duration-200", filter === f.key ? "border-brand-300 bg-brand-100 font-semibold text-brand-500" : "border-neutral-300 text-neutral-600 hover:border-brand-300 hover:text-neutral-900")}
            >
              {f.key === "overdue" && overdue > 0 ? `${f.label} · ${overdue}` : f.label}
            </button>
          ))}
        </div>
        <span className="ml-auto tabular-nums text-[13px] text-neutral-500" data-testid="invoice-count">{rows.length === invoices.length ? `${invoices.length} total` : `${rows.length} of ${invoices.length}`}</span>
      </div>
      {loading ? <p className="p-8 text-center text-sm text-neutral-500" data-testid="invoices-loading">Loading invoices…</p>
        : invoices.length === 0 ? <p className="p-8 text-center text-sm text-neutral-500" data-testid="invoice-list-empty">Create your first invoice to start tracking revenue.</p>
        : rows.length === 0 ? <p className="p-8 text-center text-sm text-neutral-500" data-testid="invoice-list-no-match">No invoices match. Try another filter or name.</p>
        : wide ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-[15px]">
              <thead>
                <tr className="text-left text-[13px] text-neutral-500">
                  <th scope="col" className="px-5 py-3 font-semibold">Invoice</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Customer</th>
                  <th scope="col" className="hidden px-3 py-3 font-semibold 2xl:table-cell">Date</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Due</th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">Amount</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Status</th>
                  <th scope="col" className="px-5 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => {
                  const note = invoiceNote(i, claimed), due = dueNote(i, today);
                  return (
                    <tr key={i.id} className="border-t border-neutral-200 transition-colors duration-200 hover:bg-white/[0.025]" data-testid={`invoice-row-${i.id}`}>
                      <td className="whitespace-nowrap px-5 py-3.5 font-mono text-sm text-neutral-600">{i.number}</td>
                      <td className="max-w-[16rem] px-3 py-3.5"><span className="block truncate font-semibold text-neutral-900">{i.customer_name}</span>{note && <span className="block truncate text-[13px] text-neutral-500">{note}</span>}</td>
                      <td className="hidden whitespace-nowrap px-3 py-3.5 text-neutral-600 2xl:table-cell">{formatDate(i.issue_date)}</td>
                      <td className="whitespace-nowrap px-3 py-3.5"><span className="block text-neutral-600">{formatDate(i.due_date)}</span>{due && <span className={cn("block text-[13px]", due.late ? "text-bad" : "text-warn")}>{due.text}</span>}</td>
                      <td className="whitespace-nowrap px-3 py-3.5 text-right"><span className="block font-semibold tabular-nums text-neutral-900">{formatINR(i.total_paise)}</span>{balance(i) && <span className="block text-[13px] tabular-nums text-neutral-500">{formatINR(i.total_paise - i.paid_paise)} due</span>}</td>
                      <td className="px-3 py-3.5"><StatusBadge status={i.status} /></td>
                      <td className="whitespace-nowrap px-5 py-3"><InvoiceActions invoice={i} actions={actions} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {rows.map((i) => {
              const note = invoiceNote(i, claimed), due = dueNote(i, today);
              return (
                <li key={i.id} className="flex flex-col gap-2.5 px-4 py-4" data-testid={`invoice-row-${i.id}`}>
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0"><span className="block truncate text-base font-semibold text-neutral-900">{i.customer_name}</span><span className="block font-mono text-xs text-neutral-500">{i.number}</span></span>
                    <span className="shrink-0 text-right"><span className="block font-semibold tabular-nums text-neutral-900">{formatINR(i.total_paise)}</span>{balance(i) && <span className="block text-xs tabular-nums text-neutral-500">{formatINR(i.total_paise - i.paid_paise)} due</span>}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] text-neutral-500">
                    <StatusBadge status={i.status} />
                    <span className="tabular-nums">{formatDate(i.issue_date)} → {formatDate(i.due_date)}</span>
                    {due && <span className={due.late ? "text-bad" : "text-warn"}>{due.text}</span>}
                  </div>
                  {note && <p className="text-[13px] text-neutral-500">{note}</p>}
                  <InvoiceActions invoice={i} actions={actions} start />
                </li>
              );
            })}
          </ul>
        )}
    </section>
  );
}

export default function Finance() {
  const me = useMe().data;
  const invoicesQuery = useInvoices();
  const expensesQuery = useExpenses();
  const summaryQuery = useFinanceSummary();
  const queue = useReminderQueue().data;
  const reminderCount = queue?.items.length ?? 0;
  const claims = usePaymentClaims(me?.user.role !== "staff").data ?? [];
  const pendingClaims = claims.filter((c) => c.status === "pending");
  const claimCount = pendingClaims.length;
  const claimed = new Set(pendingClaims.map((c) => c.invoice_id));
  const months = useAnalyticsSummary(6).data?.months ?? [];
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
  const unpaidCount = invoices.filter((invoice) => UNPAID.has(invoice.status)).length;
  const markSent = useMutation({ mutationFn: (id: string) => apiPatch<InvoiceOut>(`/finance/invoices/${id}/status`, { status: "sent" }), onSuccess: (invoice) => { qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Invoice marked as sent", { description: invoice.number }); } });
  const deleteExpense = useMutation({ mutationFn: (id: string) => apiDelete<void>(`/finance/expenses/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Expense deleted"); } });
  if (!me) return null;
  const current = months[months.length - 1];
  const monthLong = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" }).format(new Date(`${me.today.slice(0, 7)}-01T00:00:00Z`));
  const soonDays = queue?.due_soon_window_days ?? 7;
  const actions: RowActions = { onPreview: setPreview, onSend: (i) => markSent.mutate(i.id), sending: markSent.isPending, onPay: setPayment, onDates: setDatesFor };

  return (
    <div>
      <PageHeader eyebrow="Finance"
        title="Invoices and payments"
        actions={<>
          <Link to="/app/automations" className={cn(buttonVariants({ variant: "ghost" }), "text-neutral-700")} data-testid="finance-automations-link"><Workflow className="size-4" /> Automations</Link>
          <Button variant="outline" size="lg" onClick={() => setAddingExpense(true)} data-testid="add-expense-btn"><Plus className="size-4" /> Add expense</Button>
          <Button size="lg" onClick={() => setCreating(true)} data-testid="create-invoice-btn"><Plus className="size-[18px]" /> New invoice</Button>
        </>}
      />
      <section aria-label="Money summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MoneyTile testId="finance-owed" tone="glow" label="Customers owe you" value={formatINR0(summary?.outstanding_paise ?? 0)} sub={plural(unpaidCount, "unpaid invoice", "unpaid invoices")} />
        <MoneyTile testId="finance-overdue" tone={(summary?.overdue_paise ?? 0) > 0 ? "bad" : undefined} label="Overdue" value={formatINR0(summary?.overdue_paise ?? 0)} sub={plural(overdueInvoiceCount, "invoice", "invoices")} />
        <MoneyTile testId="finance-due-soon" label={`Due in the next ${soonDays} days`} value={formatINR0(queue?.due_soon_paise ?? 0)} sub={plural(queue?.due_soon_count ?? 0, "invoice", "invoices")} />
        <MoneyTile testId="finance-received" label={`Received in ${monthLong}`} value={formatINR0(current?.collected_paise ?? 0)} sub="So far this month" />
      </section>

      <Tabs value={tab} onValueChange={(value) => setSearchParams(value === "invoices" ? {} : { tab: String(value) }, { replace: true })} className="mt-7">
        <TabsList variant="line" className="w-full max-w-full justify-start gap-1 overflow-x-auto rounded-none border-b border-neutral-200 p-0 group-data-horizontal/tabs:h-auto" data-testid="finance-tabs">
          <TabsTrigger value="invoices" className={TAB} data-testid="finance-tab-invoices">Invoices</TabsTrigger>
          <TabsTrigger value="confirm" className={TAB} data-testid="finance-tab-confirm">Confirm payments{claimCount > 0 && <span className="ml-1.5 rounded-full bg-emerald-500/15 px-1.5 tabular-nums text-xs text-emerald-700" data-testid="finance-confirm-count">{claimCount}</span>}</TabsTrigger>
          <TabsTrigger value="reminders" className={TAB} data-testid="finance-tab-reminders">Payment reminders{reminderCount > 0 && <span className="ml-1.5 rounded-full bg-red-500/15 px-1.5 tabular-nums text-xs text-red-700" data-testid="finance-reminders-count">{reminderCount}</span>}</TabsTrigger>
          <TabsTrigger value="expenses" className={TAB} data-testid="finance-tab-expenses">Expenses</TabsTrigger>
          <TabsTrigger value="pnl" className={TAB} data-testid="finance-tab-pnl">Profit & loss</TabsTrigger>
        </TabsList>

        <TabsContent value="invoices" className="mt-5">
          <InvoiceList invoices={invoices} loading={invoicesQuery.isPending} today={me.today} claimed={claimed} actions={actions} />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Panel testId="finance-cash-summary">
              <PanelTitle title="Cash position" sub={`As of ${formatDate(summary?.as_of ?? me.today)} · worked out by the app, never by AI`} />
              <div className="flex flex-col gap-3 tabular-nums text-sm">
                <Row label="Billed (sent and paid invoices)" value={formatINR(summary?.billed_paise ?? 0)} />
                <Row label="Payments collected" value={formatINR(summary?.collected_paise ?? 0)} />
                <Row label="Outstanding" value={formatINR(summary?.outstanding_paise ?? 0)} />
                <Row label="Overdue" value={formatINR(summary?.overdue_paise ?? 0)} />
                <Row label="Expenses recorded" value={formatINR(summary?.expenses_paise ?? 0)} />
                <div className="flex justify-between border-t border-neutral-300 pt-3 text-neutral-900"><span>Net cash</span><span data-testid="finance-net-cash">{formatINR(summary?.net_cash_paise ?? 0)}</span></div>
              </div>
            </Panel>
            <Panel testId="finance-gst">
              <PanelTitle title="GST" sub="On your invoices, and the credit on your expenses" />
              <div className="flex flex-col gap-3 tabular-nums text-sm">
                <Row label="GST on your invoices (output)" value={formatINR(summary?.output_gst_paise ?? 0)} />
                <Row label="GST credit on expenses (input)" value={formatINR(summary?.input_gst_paise ?? 0)} />
                <div className="flex justify-between border-t border-neutral-300 pt-3 text-neutral-900"><span>Output minus input</span><span data-testid="finance-gst-value">{formatINR((summary?.output_gst_paise ?? 0) - (summary?.input_gst_paise ?? 0))}</span></div>
              </div>
              <p className="mt-5 text-xs text-neutral-500">GST is calculated only when your business profile includes a GSTIN.</p>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="confirm" className="mt-5"><PaymentClaims /></TabsContent>

        <TabsContent value="reminders" className="mt-5">
          <PaymentReminders onRecordPayment={(id) => setPayment(invoices.find((invoice) => invoice.id === id) ?? null)} />
        </TabsContent>

        <TabsContent value="expenses" className="mt-5">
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

        <TabsContent value="pnl" className="mt-5"><Panel testId="pnl-summary"><PanelTitle title={`Cash summary · ${me.organization.fy_label}`} sub="Live cash movement from payment and expense records" /><div className="grid gap-4 sm:grid-cols-3"><div><p className="text-xs text-neutral-500">Collected</p><p className="mt-1 tabular-nums text-xl text-brand-700">{formatINR(summary?.collected_paise ?? 0)}</p></div><div><p className="text-xs text-neutral-500">Expenses</p><p className="mt-1 tabular-nums text-xl text-red-700">{formatINR(summary?.expenses_paise ?? 0)}</p></div><div><p className="text-xs text-neutral-500">Net cash</p><p className="mt-1 tabular-nums text-xl text-emerald-700">{formatINR(summary?.net_cash_paise ?? 0)}</p></div></div><p className="mt-5 text-xs text-neutral-500">This is a cash summary, not a statutory profit-and-loss statement.</p></Panel></TabsContent>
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
