// "Create invoice": the form on the left, a live invoice summary on the right (redesign, Nov 2026).
// The summary uses exactly the server's arithmetic (routers/finance.py), so what you see is what gets saved.
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ChevronDown, Info, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, SimpleSelect, inputCls, stateName } from "@/components/fields";
import { ChoicePills, Question, SummaryCard, SummaryRows, SummaryTotal } from "@/components/flow";
import { ReminderDatesInput } from "@/components/finance/ReminderDates";
import { apiPost } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { useCustomers } from "@/lib/customers";
import { FINANCE_KEY, WALK_IN_ID } from "@/lib/finance";
import type { InvoiceCreateIn, InvoiceOut } from "@/lib/finance";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { msg, useT } from "@/lib/i18n";

type DraftLine = { id: string; description: string; sac: string; qty: string; rate: string; gst: string };
let lineSequence = 0;
const newDraftLine = (): DraftLine => ({ id: `line-${++lineSequence}`, description: "", sac: "998361", qty: "1", rate: "", gst: "18" });
const GST_RATES = ["0", "5", "12", "18", "28"].map((r) => ({ value: r, label: `${r}%` }));
const TERMS = [{ value: "0", label: msg("On receipt") }, { value: "7", label: msg("7 days") }, { value: "15", label: msg("15 days") }, { value: "30", label: msg("30 days") }];
const DEFAULT_TERM_DAYS = 15;

const rupeesToPaise = (value: string) => Math.round(Number(value) * 100);
function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The server's invoice arithmetic, in integer paise (backend/routers/finance.py: _calculated_lines + create_invoice). */
export function invoiceTotals(lines: { qty: number; rate_paise: number; gst_rate: number }[], gstEnabled: boolean, intraState: boolean) {
  let subtotal = 0;
  let tax = 0;
  const amounts = lines.map((l) => {
    const taxable = l.qty * l.rate_paise;
    const lineTax = gstEnabled ? Math.floor((taxable * l.gst_rate + 50) / 100) : 0;
    subtotal += taxable;
    tax += lineTax;
    return taxable;
  });
  const cgst = intraState ? Math.floor(tax / 2) : 0;
  const sgst = intraState ? tax - cgst : 0;
  const igst = intraState ? 0 : tax;
  const gross = subtotal + tax;
  const total = Math.floor((gross + 50) / 100) * 100;
  return { amounts, subtotal, tax, cgst, sgst, igst, roundOff: total - gross, total };
}

export function CreateInvoiceDialog({ open, onOpenChange, today }: { open: boolean; onOpenChange: (v: boolean) => void; today: string }) {
  const { t } = useT();
  const org = useMe().data?.organization;
  const { data: customers = [] } = useCustomers();
  const qc = useQueryClient();
  const [customerId, setCustomerId] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => [newDraftLine()]);
  const [dueDate, setDueDate] = useState(() => addDays(today, DEFAULT_TERM_DAYS));
  const [reminderDates, setReminderDates] = useState<string[]>([]);
  const [showReminders, setShowReminders] = useState(false);
  const [error, setError] = useState("");
  const activeCustomers = useMemo(() => customers.filter((c) => c.segment !== "inactive"), [customers]);
  const customerOptions = useMemo(() => [
    { value: WALK_IN_ID, label: t("Walk-in customer (counter sale)") },
    ...activeCustomers.map((c) => ({ value: c.id, label: c.name })),
  ], [activeCustomers, t]);
  const walkIn = customerId === WALK_IN_ID;
  // A walk-in sale is billed in the shop's own state, to nobody in particular.
  const customer = walkIn
    ? { name: t("Walk-in customer"), state_code: org?.state_code ?? "", contact_person: "", gstin: null as string | null }
    : activeCustomers.find((c) => c.id === customerId);

  const gstEnabled = !!org?.gstin;
  const intraState = !gstEnabled || !customer || walkIn || customer.state_code === org?.state_code;
  const parsed = lines.map((l) => ({ description: l.description, sac: l.sac, qty: Number(l.qty) || 0, rate_paise: rupeesToPaise(l.rate) || 0, gst_rate: Number(l.gst) || 0 }));
  const totals = invoiceTotals(parsed, gstEnabled, intraState);
  const termDays = daysBetween(today, dueDate);
  const term = TERMS.find((option) => Number(option.value) === termDays)?.value ?? "";
  const termOptions = TERMS.map((option) => ({ ...option, label: t(option.label) }));

  const reset = () => { setCustomerId(""); setDueDate(addDays(today, DEFAULT_TERM_DAYS)); setReminderDates([]); setShowReminders(false); setLines([newDraftLine()]); setError(""); };
  const save = useMutation({
    mutationFn: (body: InvoiceCreateIn) => apiPost<InvoiceOut>("/finance/invoices", body),
    onSuccess: (invoice) => { void qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success(t("Draft invoice created"), { description: `${invoice.number} · ${formatINR(invoice.total_paise)}` }); onOpenChange(false); reset(); },
  });
  const upd = (i: number, k: Exclude<keyof DraftLine, "id">, v: string) => { setError(""); setLines((ls) => ls.map((line, index) => (index === i ? { ...line, [k]: v } : line))); };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!customerId) return setError(t("Choose a customer"));
    if (!dueDate) return setError(t("Choose a due date"));
    if (parsed.some((l) => !l.description.trim() || l.rate_paise <= 0)) return setError(t("Each line needs a description and a rate"));
    if (parsed.some((l) => !Number.isInteger(l.qty) || l.qty < 1)) return setError(t("Quantity must be a whole number (1 or more)"));
    setError("");
    save.mutate({ customer_id: customerId, issue_date: today, due_date: dueDate, lines: parsed, reminder_dates: walkIn ? [] : [...new Set(reminderDates.filter(Boolean))].sort() });
  };

  const filledLines = parsed.map((l, i) => ({ ...l, amount: totals.amounts[i] })).filter((l) => l.description.trim() || l.amount > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] gap-0 overflow-y-auto border-neutral-800 bg-surface p-0 sm:max-w-5xl" data-testid="create-invoice-dialog">
        <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_1fr]">
          <form onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-7 p-5 sm:p-7" data-testid="create-invoice-form">
            <div>
              <DialogTitle className="font-heading text-2xl font-semibold tracking-tight text-neutral-50">{t("Create invoice")}</DialogTitle>
              <DialogDescription className="mt-1">{t("Saved as a draft. Numbering, GST and totals are worked out on the server — the summary shows exactly what you'll get.")}</DialogDescription>
            </div>

            <Question n={1} title={t("Who is it for?")}>
              <SimpleSelect id="inv-customer" value={customerId} onChange={(v) => { setError(""); setCustomerId(v); if (v === WALK_IN_ID) { setDueDate(today); setReminderDates([]); setShowReminders(false); } }} options={customerOptions} placeholder={t("Choose customer")} testId="invoice-customer-select" />
              {walkIn ? (
                <p className="text-xs text-neutral-500" data-testid="invoice-walk-in-note">{t("For counter sales to people you don't need to save. It doesn't count toward your plan's customers and never gets payment reminders.")}</p>
              ) : customer && (
                <p className="text-xs text-neutral-500" data-testid="invoice-customer-meta">{[customer.contact_person, stateName(customer.state_code), customer.gstin ? `GSTIN ${customer.gstin}` : t("No GSTIN")].filter(Boolean).join(" · ")}</p>
              )}
            </Question>

            <Question n={2} title={t("What are you billing?")} hint={gstEnabled ? t("GST per line: pick the rate that applies (most services are 18%).") : undefined}>
              {!gstEnabled && (
                <p className="flex gap-2 rounded-xl border border-neutral-800 bg-sunken p-3 text-xs text-neutral-400" data-testid="invoice-no-gst-note">
                  <Info className="mt-0.5 size-3.5 shrink-0 text-mint-300" /> {t("No GST is added: your business has no GSTIN yet. Add it in Settings → Business profile to charge GST.")}
                </p>
              )}
              <div className="flex flex-col gap-3">
                {lines.map((l, i) => (
                  <div key={l.id} className="rounded-xl border border-neutral-800 bg-sunken/60 p-3" data-testid={`invoice-line-${i}`}>
                    <div className="flex gap-2">
                      <input className={cn(inputCls, "h-10 flex-1")} placeholder={t("What did you sell? (e.g. Website design)")} value={l.description} onChange={(e) => upd(i, "description", e.target.value)} data-testid={`invoice-line-${i}-description`} aria-label={t("Line {n} description", { n: i + 1 })} />
                      {lines.length > 1 && (
                        <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="grid size-10 shrink-0 place-items-center rounded-xl border border-neutral-800 text-neutral-500 hover:border-red-400/40 hover:text-red-300" data-testid={`invoice-line-${i}-remove`} aria-label={t("Remove line {n}", { n: i + 1 })}>
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>
                    <div className="mt-2 grid grid-cols-[4.5rem_1fr] gap-2 sm:grid-cols-[4.5rem_1fr_6.5rem_7.5rem]">
                      <label className="flex flex-col gap-1 text-[11px] text-neutral-500">{t("Qty")}
                        <input className={cn(inputCls, "h-10 font-mono")} inputMode="numeric" value={l.qty} onChange={(e) => upd(i, "qty", e.target.value)} data-testid={`invoice-line-${i}-qty`} />
                      </label>
                      <label className="flex flex-col gap-1 text-[11px] text-neutral-500">{t("Rate (₹)")}
                        <input className={cn(inputCls, "h-10 font-mono")} inputMode="decimal" placeholder="0.00" value={l.rate} onChange={(e) => upd(i, "rate", e.target.value)} data-testid={`invoice-line-${i}-rate`} />
                      </label>
                      <label className="flex flex-col gap-1 text-[11px] text-neutral-500">SAC / HSN
                        <input className={cn(inputCls, "h-10 font-mono")} value={l.sac} onChange={(e) => upd(i, "sac", e.target.value)} data-testid={`invoice-line-${i}-sac`} />
                      </label>
                      <div className="flex flex-col justify-end gap-1 text-right text-[11px] text-neutral-500">{t("Amount")}
                        <span className="flex h-10 items-center justify-end font-mono text-sm text-neutral-100" data-testid={`invoice-line-${i}-amount`}>{formatINR(totals.amounts[i] ?? 0)}</span>
                      </div>
                    </div>
                    {gstEnabled && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-neutral-500">GST</span>
                        <ChoicePills size="sm" value={l.gst} onChange={(v) => upd(i, "gst", v)} options={GST_RATES} testId={`invoice-line-${i}-gst`} label={t("GST rate for line {n}", { n: i + 1 })} />
                      </div>
                    )}
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" className="self-start gap-1.5" onClick={() => setLines((ls) => [...ls, newDraftLine()])} data-testid="invoice-add-line">
                  <Plus className="size-3.5" /> {t("Add line")}
                </Button>
              </div>
            </Question>

            <Question n={3} title={t("When should they pay?")}>
              <ChoicePills value={term} onChange={(v) => setDueDate(addDays(today, Number(v)))} options={termOptions} testId="invoice-due-terms" label={t("Payment terms")} />
              <Field label={t("Due date")} htmlFor="inv-due">
                <input id="inv-due" type="date" min={today} value={dueDate} onChange={(event) => setDueDate(event.target.value)} className={cn(inputCls, "[color-scheme:dark] sm:max-w-56")} data-testid="invoice-due-date-input" />
              </Field>
              {!walkIn && <button type="button" onClick={() => setShowReminders((v) => !v)} aria-expanded={showReminders || reminderDates.length > 0} className="inline-flex items-center gap-1.5 self-start text-xs text-mint-300 hover:text-mint-200" data-testid="invoice-reminders-toggle">
                <ChevronDown className={cn("size-3.5 transition-transform", (showReminders || reminderDates.length > 0) && "rotate-180")} /> {t("Pick reminder dates (optional)")}
              </button>}
              {!walkIn && (showReminders || reminderDates.length > 0) && (
                <Field label={t("Remind the customer on")} htmlFor="reminder-dates-0" hint={t("Up to 5 dates. Reminder emails go out at 9:00 AM IST on these days instead of the standard schedule, each with a link to pay.")}>
                  <ReminderDatesInput dates={reminderDates} onChange={setReminderDates} min={today} testId="invoice-reminder-dates" />
                </Field>
              )}
            </Question>

            {error && <p className="text-xs text-red-300" data-testid="create-invoice-error" role="alert">{error}</p>}
            {save.isError && <p className="text-xs text-red-300" data-testid="create-invoice-server-error" role="alert">{errorMessage(save.error)}</p>}
            <div className="flex flex-col-reverse gap-3 sm:flex-row">
              <Button type="button" variant="outline" className="h-12 sm:w-32" onClick={() => onOpenChange(false)} data-testid="create-invoice-cancel">{t("Cancel")}</Button>
              <Button type="submit" disabled={save.isPending} className="h-12 flex-1 bg-mint-400 text-[0.95rem] text-canvas hover:bg-mint-300" data-testid="create-invoice-submit">
                {save.isPending ? t("Creating…") : `${t("Create draft")} · ${formatINR(totals.total)}`}
              </Button>
            </div>
          </form>

          <div className="border-t border-neutral-800 bg-canvas/40 p-5 sm:p-7 lg:border-l lg:border-t-0">
            <SummaryCard
              testId="invoice-summary"
              className="lg:sticky lg:top-7"
              eyebrow={<span className="inline-flex rounded-full bg-neutral-200 px-2.5 py-1 text-[11px] font-semibold text-neutral-700">{t("Draft invoice")}</span>}
              title={customer ? t("Invoice for") : t("New invoice")}
              accent={customer?.name}
            >
              <SummaryRows rows={[
                { label: t("Issued"), value: formatDate(today) },
                { label: t("Due"), value: `${formatDate(dueDate || today)}${termDays === 0 ? ` · ${t("on receipt")}` : termDays > 0 ? ` · ${t("{n} days", { n: termDays })}` : ""}`, testId: "invoice-summary-due" },
                ...(gstEnabled && customer ? [{ label: t("Place of supply"), value: `${stateName(customer.state_code)}${intraState ? "" : ` · ${t("inter-state")}`}` }] : []),
              ]} />
              <div className="mt-5 border-t border-neutral-200 pt-4" data-testid="invoice-summary-lines">
                {filledLines.length === 0
                  ? <p className="text-sm text-neutral-600">{t("Add what you're billing — each line shows up here.")}</p>
                  : filledLines.map((l, i) => (
                    <div key={i} className="flex items-baseline justify-between gap-4 py-1 text-sm">
                      <span className="min-w-0 truncate text-neutral-700">{l.description.trim() || t("Untitled line")} <span className="text-neutral-500">× {l.qty || 0}</span></span>
                      <span className="shrink-0 font-mono text-ink">{formatINR(l.amount)}</span>
                    </div>
                  ))}
              </div>
              <SummaryRows testId="invoice-summary-tax" rows={[
                { label: t("Subtotal"), value: formatINR(totals.subtotal) },
                ...(!gstEnabled ? [{ label: "GST", value: t("Not charged"), muted: true }]
                  : intraState ? [{ label: "CGST", value: formatINR(totals.cgst), testId: "invoice-summary-cgst" }, { label: "SGST", value: formatINR(totals.sgst), testId: "invoice-summary-sgst" }]
                  : [{ label: "IGST", value: formatINR(totals.igst), testId: "invoice-summary-igst" }]),
                ...(totals.roundOff ? [{ label: t("Round off"), value: formatINR(totals.roundOff), muted: true }] : []),
              ]} />
              <SummaryTotal label={t("Total")} value={formatINR(totals.total)} testId="invoice-summary-total"
                note={t("It stays a draft until you send it. Once sent, the customer gets a payment page with UPI and bank details.")} />
            </SummaryCard>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
