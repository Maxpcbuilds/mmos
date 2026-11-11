import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { FilePlus2, Eye, Plus, Trash2, TrendingUp, Wallet, AlertTriangle, Landmark } from "lucide-react";
import { motion } from "motion/react";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChartTooltipBox, PageHeader, Panel, PanelTitle, PhaseTag, SampleNote, StatCard, StatusBadge, chartColors, stagger } from "@/components/common";
import { Field, SimpleSelect, inputCls } from "@/components/fields";
import { ageingBuckets, computeTotals, demoApi, expensesByCategory, financeSummary, useDemo } from "@/lib/demo-data";
import type { Invoice, InvoiceLine, InvoiceStatus } from "@/lib/demo-data";
import { formatDate, formatINR, formatINR0, formatINRCompact } from "@/lib/format";
import { cn } from "@/lib/utils";

type DraftLine = { uid: string; description: string; sac: string; qty: string; rate: string; gst: string };
let draftSeq = 0;
const newDraftLine = (): DraftLine => ({ uid: `line-${++draftSeq}`, description: "", sac: "998361", qty: "1", rate: "", gst: "18" });
const GST_OPTIONS = ["0", "5", "12", "18", "28"].map((r) => ({ value: r, label: `${r}%` }));

const statusFilters: (InvoiceStatus | "all")[] = ["all", "paid", "partial", "overdue", "sent", "draft"];
const AGE_COLORS = ["#38BDF8", "#A78BFA", "#FBBF24", "#FB923C", "#F87171"];
const AGEING_CHART_MARGIN = { left: -8, right: 4 };
const CHART_CURSOR = { fill: "rgba(148,163,184,0.06)" };
const BAR_RADIUS: [number, number, number, number] = [6, 6, 0, 0];
const CATEGORY_BAR_INITIAL = { width: 0 };
const CATEGORY_BAR_TRANSITION = { duration: 0.6 };

function InvoicePreview({ invoice, onClose }: { invoice: Invoice | null; onClose: () => void }) {
  const org = useDemo("organization", demoApi.organization);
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
                  <p className="font-heading text-lg font-semibold text-white">{org.legal_name}</p>
                  <p className="text-xs text-slate-400">{org.address}</p>
                  <p className="mt-1 font-mono text-xs text-slate-300">GSTIN {invoice.seller_gstin} · State {org.state} ({org.state_code})</p>
                </div>
                <div className="sm:text-right">
                  <p className="eyebrow">Tax invoice</p>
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
                  <p className="text-slate-100">{invoice.place_of_supply}</p>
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
                        <td className="py-2 text-right font-mono">{formatINR(l.qty * l.rate_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="ml-auto mt-4 flex max-w-xs flex-col gap-1.5 border-t border-slate-800 pt-4 font-mono text-xs" data-testid="invoice-preview-totals">
                <Row k="Taxable value" v={formatINR(invoice.subtotal_paise)} />
                {invoice.intra_state ? (
                  <>
                    <Row k="CGST" v={formatINR(invoice.cgst_paise)} />
                    <Row k="SGST" v={formatINR(invoice.sgst_paise)} />
                  </>
                ) : <Row k="IGST" v={formatINR(invoice.igst_paise)} />}
                <Row k="Round-off" v={`${invoice.round_off_paise >= 0 ? "+" : "−"}${formatINR(Math.abs(invoice.round_off_paise))}`} />
                <div className="mt-1 flex justify-between border-t border-slate-700 pt-2 text-sm text-white"><span>Total</span><span data-testid="invoice-preview-total">{formatINR(invoice.total_paise)}</span></div>
                <Row k="Paid" v={formatINR(invoice.paid_paise)} />
                <Row k="Balance due" v={formatINR(invoice.total_paise - invoice.paid_paise)} />
              </div>
              <div className="mt-4 grid gap-2 rounded-lg border border-dashed border-slate-700 p-3 text-[11px] text-slate-500 sm:grid-cols-2">
                <p>IRN: — (e-invoice reserved)</p>
                <p>Signed QR: — (e-invoice reserved)</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" disabled data-testid="invoice-download-pdf">Download PDF</Button>
              <Button variant="outline" size="sm" disabled data-testid="invoice-send-email">Email to customer</Button>
              <PhaseTag phase={4} />
              <SampleNote>Totals shown come from sample data</SampleNote>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between text-slate-400"><span>{k}</span><span className="text-slate-200">{v}</span></div>;
}

function CreateInvoiceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const customers = useDemo("customers", demoApi.customers);
  const org = useDemo("organization", demoApi.organization);
  const [customerId, setCustomerId] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => [newDraftLine()]);
  const customerOptions = useMemo(
    () => customers.filter((c) => c.segment !== "inactive").map((c) => ({ value: c.id, label: c.name })),
    [customers],
  );
  const [error, setError] = useState("");
  const cust = customers.find((c) => c.id === customerId);
  const intra = cust ? cust.state === org.state : true;
  const parsed: InvoiceLine[] = lines.map((l) => ({
    description: l.description,
    sac: l.sac,
    qty: Math.max(0, Number(l.qty) || 0),
    rate_paise: Math.round((Number(l.rate) || 0) * 100),
    gst_rate: Number(l.gst) || 0,
  }));
  const t = computeTotals(parsed, intra);
  const upd = (i: number, k: Exclude<keyof DraftLine, "uid">, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!cust) return setError("Choose a customer");
    if (parsed.some((l) => !l.description.trim() || l.qty <= 0 || l.rate_paise <= 0)) return setError("Each line needs a description, quantity and rate");
    setError("");
    toast.success("Invoice preview ready", { description: "Demo only — invoices are created and numbered on the server from Phase 4. Nothing was saved." });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-slate-800 bg-[#0F172A] sm:max-w-2xl" data-testid="create-invoice-dialog">
        <DialogHeader>
          <DialogTitle className="text-slate-50">Create invoice <span className="ml-2 align-middle"><PhaseTag phase={4} label="Saving in" /></span></DialogTitle>
          <DialogDescription>Totals below are a preview only. From Phase 4 the server calculates and numbers every invoice.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4" data-testid="create-invoice-form">
          <Field label="Customer" htmlFor="inv-customer" hint={cust ? `${cust.state} · ${intra ? "CGST + SGST" : "IGST"}` : undefined}>
            <SimpleSelect id="inv-customer" value={customerId} onChange={setCustomerId} options={customerOptions} placeholder="Choose customer" testId="invoice-customer-select" />
          </Field>
          <div className="flex flex-col gap-3">
            {lines.map((l, i) => (
              <div key={l.uid} className="grid grid-cols-6 gap-2 rounded-lg border border-slate-800 p-3 sm:grid-cols-12" data-testid={`invoice-line-${i}`}>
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
          <div className="ml-auto flex w-full max-w-xs flex-col gap-1.5 rounded-lg border border-slate-800 p-3 font-mono text-xs" data-testid="create-invoice-totals">
            <Row k="Taxable value" v={formatINR(t.subtotal)} />
            {intra ? <><Row k="CGST" v={formatINR(t.cgst)} /><Row k="SGST" v={formatINR(t.sgst)} /></> : <Row k="IGST" v={formatINR(t.igst)} />}
            <Row k="Round-off" v={`${t.round_off >= 0 ? "+" : "−"}${formatINR(Math.abs(t.round_off))}`} />
            <div className="flex justify-between border-t border-slate-700 pt-2 text-sm text-white"><span>Total (preview)</span><span data-testid="create-invoice-total">{formatINR(t.total)}</span></div>
          </div>
          {error && <p className="text-xs text-red-300" data-testid="create-invoice-error">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="create-invoice-cancel">Cancel</Button>
            <Button type="submit" className="bg-sky-500 text-[#0B0F19] hover:bg-sky-400" data-testid="create-invoice-submit">Preview invoice (demo)</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Finance() {
  const invoices = useDemo("invoices", demoApi.invoices);
  const expenses = useDemo("expenses", demoApi.expenses);
  const org = useDemo("organization", demoApi.organization);
  const s = financeSummary();
  const [filter, setFilter] = useState<InvoiceStatus | "all">("all");
  const [preview, setPreview] = useState<Invoice | null>(null);
  const [creating, setCreating] = useState(false);
  const ageing = useMemo(() => ageingBuckets(), []);
  const byCat = useMemo(() => expensesByCategory(), []);
  const maxCat = Math.max(...byCat.map((c) => c.amount_paise));
  const list = useMemo(() => invoices.filter((invoice) => filter === "all" || invoice.status === filter), [filter, invoices]);
  const overdueInvoiceCount = useMemo(() => invoices.filter((invoice) => invoice.status === "overdue").length, [invoices]);
  const ageingChartData = useMemo(() => ageing.map((bucket) => ({ ...bucket, amount: bucket.amount_paise / 100 })), [ageing]);

  return (
    <div>
      <PageHeader
        eyebrow="AI Finance Manager"
        title="Finance"
        description={`Invoices, expenses and profit for ${org.fy_label}. Calculations are regular code, not AI.`}
        actions={<Button onClick={() => setCreating(true)} data-testid="create-invoice-btn" className="gap-2 bg-sky-500 text-[#0B0F19] hover:bg-sky-400"><FilePlus2 className="size-4" /> Create invoice</Button>}
      />
      <motion.div variants={stagger} initial="hidden" animate="show" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard testId="finance-fy-revenue" label={`Revenue · ${org.fy_label}`} value={formatINRCompact(s.fy_revenue_paise)} icon={TrendingUp} hint={formatINR0(s.fy_revenue_paise)} />
        <StatCard testId="finance-outstanding" label="Outstanding receivables" value={formatINR0(s.outstanding_paise)} icon={Wallet} delta={`${overdueInvoiceCount} overdue invoices`} tone="warn" />
        <StatCard testId="finance-overdue" label="Overdue" value={formatINR0(s.overdue_paise)} icon={AlertTriangle} tone="down" delta="Needs follow-up" />
        <StatCard testId="finance-gst" label="GST · output vs input (sample)" value={formatINR0(s.output_gst_paise - s.input_gst_paise)} icon={Landmark} hint={`Out ${formatINRCompact(s.output_gst_paise)} · ITC ${formatINRCompact(s.input_gst_paise)}`} />
      </motion.div>

      <Tabs defaultValue="invoices" className="mt-6">
        <TabsList className="bg-[#111827]" data-testid="finance-tabs">
          <TabsTrigger value="invoices" data-testid="finance-tab-invoices">Invoices</TabsTrigger>
          <TabsTrigger value="expenses" data-testid="finance-tab-expenses">Expenses</TabsTrigger>
          <TabsTrigger value="pnl" data-testid="finance-tab-pnl">Profit & loss</TabsTrigger>
        </TabsList>

        <TabsContent value="invoices" className="mt-4">
          <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Panel className="p-0" testId="invoice-list">
              <div className="flex gap-1.5 overflow-x-auto border-b border-slate-800 p-3">
                {statusFilters.map((f) => (
                  <button key={f} type="button" onClick={() => setFilter(f)} data-testid={`invoice-filter-${f}`} data-active={filter === f} className={cn("whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors duration-200", filter === f ? "bg-[#1E293B] text-sky-300" : "text-slate-400 hover:text-slate-100")}>
                    {f === "partial" ? "Partially paid" : f}
                  </button>
                ))}
              </div>
              <div className="divide-y divide-slate-800/80">
                {list.map((i) => (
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
                    <Button variant="ghost" size="icon-sm" onClick={() => setPreview(i)} data-testid={`invoice-preview-button-${i.id}`} aria-label="Preview invoice"><Eye className="size-4" /></Button>
                  </div>
                ))}
                {list.length === 0 && <p className="p-8 text-center text-sm text-slate-500" data-testid="invoice-list-empty">No invoices with this status.</p>}
              </div>
            </Panel>
            <Panel testId="ageing-chart">
              <PanelTitle title="Outstanding ageing" sub={`Days past due as of ${formatDate(org.as_of)}`} />
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={ageingChartData} margin={AGEING_CHART_MARGIN}>
                    <CartesianGrid stroke={chartColors.grid} vertical={false} />
                    <XAxis dataKey="bucket" stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={10} interval={0} />
                    <YAxis stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={10} tickFormatter={(v: number) => formatINRCompact(v * 100)} width={56} />
                    <Tooltip cursor={CHART_CURSOR} content={({ active, payload, label }) => active && payload?.length ? <ChartTooltipBox title={String(label)} rows={[{ label: "Due", value: formatINR0(Number(payload[0].value) * 100) }]} /> : null} />
                    <Bar dataKey="amount" radius={BAR_RADIUS} maxBarSize={42}>
                      {ageing.map((a, i) => <Cell key={a.bucket} fill={AGE_COLORS[i]} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <SampleNote>Sample data</SampleNote>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="expenses" className="mt-4">
          <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
            <Panel className="p-0" testId="expense-list">
              <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
                <p className="text-sm font-medium text-slate-100">March 2026 expenses</p>
                <Button variant="outline" size="sm" data-testid="add-expense-btn" onClick={() => toast("Expense tracking is saved from Phase 4", { description: "Demo only — nothing was stored." })}>Add expense</Button>
              </div>
              <div className="divide-y divide-slate-800/80">
                {expenses.map((e) => (
                  <div key={e.id} className="flex items-center gap-3 px-4 py-3" data-testid={`expense-row-${e.id}`}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-100">{e.vendor}</p>
                      <p className="text-[11px] text-slate-500">{formatDate(e.date)} · {e.category} · {e.mode}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-sm text-slate-100">{formatINR(e.amount_paise)}</p>
                      {e.gst_paise > 0 && <p className="font-mono text-[10px] text-slate-500">GST {formatINR(e.gst_paise)}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
            <Panel testId="expense-categories">
              <PanelTitle title="By category" sub="March 2026 · month to date" />
              <div className="flex flex-col gap-3.5">
                {byCat.map((c) => (
                  <div key={c.category}>
                    <div className="mb-1 flex justify-between text-xs"><span className="text-slate-300">{c.category}</span><span className="font-mono text-slate-400">{formatINR0(c.amount_paise)}</span></div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <motion.div initial={CATEGORY_BAR_INITIAL} animate={{ width: `${(c.amount_paise / maxCat) * 100}%` }} transition={CATEGORY_BAR_TRANSITION} className="h-full rounded-full bg-gradient-to-r from-red-400/80 to-amber-300/80" />
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="pnl" className="mt-4">
          <Panel testId="pnl-summary">
            <PanelTitle title={`Profit & loss · ${org.fy_label} (Apr–15 Mar)`} sub="Simple summary — accountant-grade statements arrive in Phase 4" right={<SampleNote>Sample data</SampleNote>} />
            <div className="grid gap-6 lg:grid-cols-3">
              {[
                { k: "Revenue", v: s.fy_revenue_paise, c: "text-sky-300" },
                { k: "Expenses", v: s.fy_expenses_paise, c: "text-red-300" },
                { k: "Net profit", v: s.fy_profit_paise, c: "text-emerald-300" },
              ].map((x) => (
                <div key={x.k} className="rounded-xl border border-slate-800 bg-[#0F172A]/60 p-5" data-testid={`pnl-${x.k.toLowerCase().replace(" ", "-")}`}>
                  <p className="text-xs text-slate-500">{x.k}</p>
                  <p className={cn("mt-1 font-mono text-2xl", x.c)}>{formatINR0(x.v)}</p>
                </div>
              ))}
            </div>
            <div className="mt-6 grid gap-2 font-mono text-sm">
              <Row k="Gross revenue (excl. GST)" v={formatINR(s.fy_revenue_paise)} />
              <Row k="Operating expenses" v={`− ${formatINR(s.fy_expenses_paise)}`} />
              <div className="flex justify-between border-t border-slate-700 pt-2 text-white"><span>Net profit before tax</span><span>{formatINR(s.fy_profit_paise)}</span></div>
              <Row k="Net margin" v={`${((s.fy_profit_paise / s.fy_revenue_paise) * 100).toFixed(1)}%`} />
            </div>
          </Panel>
        </TabsContent>
      </Tabs>

      <InvoicePreview invoice={preview} onClose={() => setPreview(null)} />
      <CreateInvoiceDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
