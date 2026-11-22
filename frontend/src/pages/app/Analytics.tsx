import { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { AlertTriangle, ArrowRight, BarChart3, FlaskConical, Lock, Repeat, Sparkles, TrendingUp, Users, Wallet } from "lucide-react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltipBox, PageHeader, Panel, PanelTitle, ReportsTabs, SegmentBadge, chartColors, stagger } from "@/components/common";
import { StatCard } from "@/components/StatCard";
import { buttonVariants } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { usePlanFeatures } from "@/lib/billing";
import { PlanLocked } from "@/components/billing/PlanLocked";
import { monthLabel, useAnalyticsSummary, useAtRisk, useForecast } from "@/lib/analytics";
import type { AnalyticsKpis, AtRiskCustomer, ForecastOut } from "@/lib/analytics";
import { formatDate, formatINR0, formatINRCompact, initials } from "@/lib/format";
import { SalesChart3D } from "@/components/motion/SalesChart3D";
import type { ChartMonth } from "@/components/motion/SalesChart3D";
import { inSignedInApp } from "@/components/motion/support";
import { cn } from "@/lib/utils";

type TooltipProps = {
  active?: boolean;
  label?: string | number;
  payload?: ReadonlyArray<{ name?: string | number; value?: unknown; color?: string; dataKey?: unknown }>;
};

function rupeeTooltip({ active, payload, label }: TooltipProps) {
  if (!active || !payload?.length) return null;
  const rows = payload
    .filter((p) => p.value != null)
    .map((p) => ({
      label: String(p.name),
      value: Array.isArray(p.value) ? `${formatINR0(Number(p.value[0]) * 100)} – ${formatINR0(Number(p.value[1]) * 100)}` : formatINR0(Number(p.value) * 100),
      color: String(p.color),
    }));
  return <ChartTooltipBox title={String(label)} rows={rows} />;
}

const RANGES = [{ key: 6, label: "Last 6 months" }, { key: 12, label: "Last 12 months" }] as const;
const CHART_MARGIN = { left: -8, right: 8, top: 8 };
const CHART_CURSOR = { fill: "rgba(16, 32, 31, 0.05)" };
const BAR_RADIUS: [number, number, number, number] = [4, 4, 0, 0];
const LINE_DOT = { r: 3 };
const BAR_ENTER = { width: 0 };
const BAR_TRANSITION = { duration: 0.7, ease: "easeOut" } as const;
const axisTick = (v: number) => formatINRCompact(v * 100);

function KpiCards({ k }: { k: AnalyticsKpis }) {
  const growth = k.growth_pct;
  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        testId="analytics-growth" label={`Billed · ${k.fy_label} to date`} value={formatINR0(k.billed_fy_paise)} icon={TrendingUp}
        delta={growth == null ? undefined : `${growth >= 0 ? "+" : ""}${growth}% vs last FY`} tone={growth == null ? "neutral" : growth >= 0 ? "up" : "down"}
        hint={growth == null ? "No billing in the same period last FY" : `was ${formatINRCompact(k.billed_prev_fy_same_period_paise)}`}
      />
      <StatCard testId="analytics-avg-month" label="Average monthly billing" value={k.avg_monthly_billed_paise == null ? "—" : formatINR0(k.avg_monthly_billed_paise)} icon={Repeat} hint={k.completed_months ? `Over ${k.completed_months} completed month${k.completed_months === 1 ? "" : "s"}` : "No completed months yet"} />
      <StatCard testId="analytics-active-clients" label="Active paying customers" value={String(k.active_customers)} icon={Users} hint={`Billed in the last 90 days · ${k.leads} lead${k.leads === 1 ? "" : "s"} in pipeline`} />
      <StatCard
        testId="analytics-collection" label="Collected of billed" value={k.collection_rate_pct == null ? "—" : `${k.collection_rate_pct}%`} icon={Wallet}
        tone={k.collection_rate_pct != null && k.collection_rate_pct < 60 ? "warn" : "neutral"}
        delta={k.avg_days_to_pay == null ? undefined : `${k.avg_days_to_pay} days to get paid`} hint={k.avg_days_to_pay == null ? "No fully paid invoices yet" : `avg over ${k.paid_invoices} paid invoice${k.paid_invoices === 1 ? "" : "s"}`}
      />
    </motion.div>
  );
}

function ForecastPanel({ data, isPending }: { data: ForecastOut | undefined; isPending: boolean }) {
  const [showDetail, setShowDetail] = useState(false);
  if (isPending || !data) return <Panel testId="analytics-forecast"><p className="text-sm text-neutral-500">Loading forecast…</p></Panel>;
  if (data.status !== "ok") {
    const have = data.history.length;
    return (
      <Panel testId="analytics-forecast" className="border-teal-500/20">
        <PanelTitle title="Billing forecast" sub="Next 3 months with a likely range" />
        <div className="rounded-xl border border-dashed border-neutral-200 p-6 text-center" data-testid="forecast-insufficient">
          <FlaskConical className="mx-auto size-6 text-teal-700" />
          <p className="mt-3 text-sm text-neutral-800">{data.message}</p>
          <div className="mx-auto mt-3 h-1.5 max-w-48 overflow-hidden rounded-full bg-neutral-200"><div className="h-full rounded-full bg-teal-600" style={{ width: `${Math.min(100, (have / 4) * 100)}%` }} /></div>
          <p className="mt-2 text-xs text-neutral-500">MAXIMUMOS won't guess: forecasts appear once there's enough history to test them against.</p>
        </div>
      </Panel>
    );
  }
  const history = data.history.slice(-9);
  const last = history[history.length - 1];
  const rows = [
    ...history.map((h) => ({ month: monthLabel(h.month), actual: h.billed_paise / 100, forecast: null as number | null, band: null as [number, number] | null })),
    ...data.forecast.map((f) => ({ month: monthLabel(f.month), actual: null as number | null, forecast: f.expected_paise / 100, band: [f.low_paise / 100, f.high_paise / 100] as [number, number] })),
  ];
  const bridge = rows[history.length - 1];
  bridge.forecast = last.billed_paise / 100;
  bridge.band = [last.billed_paise / 100, last.billed_paise / 100];
  const bt = data.backtest!;
  const method = data.method!;
  return (
    <Panel testId="analytics-forecast" className="border-teal-500/20">
      <PanelTitle title="Billing forecast" sub="Next 3 months with a likely range" />
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={CHART_MARGIN}>
            <CartesianGrid stroke={chartColors.grid} vertical={false} />
            <XAxis dataKey="month" stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={12} />
            <YAxis stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={11} tickFormatter={axisTick} width={60} />
            <Tooltip content={rupeeTooltip} />
            <Area animationDuration={450} dataKey="band" name="Likely range" stroke="none" fill={chartColors.forecast} fillOpacity={0.14} connectNulls />
            <Line animationDuration={450} dataKey="actual" name="Billed" stroke={chartColors.revenue} strokeWidth={2} dot={LINE_DOT} connectNulls />
            <Line animationDuration={450} dataKey="forecast" name="Forecast" stroke={chartColors.forecast} strokeWidth={2} strokeDasharray="5 4" dot={LINE_DOT} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-3" data-testid="forecast-points">
        {data.forecast.map((f) => (
          <div key={f.month} className="rounded-lg border border-neutral-200 bg-sunken/60 px-3 py-2">
            <p className="text-xs text-neutral-500">{monthLabel(f.month, true)}</p>
            <p className="tabular-nums text-sm text-neutral-950">{formatINR0(f.expected_paise)}</p>
            <p className="tabular-nums text-xs text-neutral-500">{formatINRCompact(f.low_paise)} – {formatINRCompact(f.high_paise)}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-lg border border-neutral-200 bg-sunken/40 p-3 text-xs" data-testid="forecast-method">
        <p className="text-neutral-800">Method: <span className="font-medium text-neutral-950">{method.name}</span></p>
        <p className="mt-1 text-neutral-600">{method.description}</p>
        <p className="mt-1 text-neutral-600" data-testid="forecast-backtest">
          {method.key === "naive"
            ? `No smoother method beat this baseline when tested on your last ${bt.months_tested} months, so MAXIMUMOS keeps it.`
            : `Tested on your last ${bt.months_tested} months: ${bt.improvement_pct}% lower error than "same as last month" (typical miss ${formatINRCompact(bt.model_mae_paise)} vs ${formatINRCompact(bt.baseline_mae_paise)}).`}
        </p>
        <button type="button" onClick={() => setShowDetail((v) => !v)} className="mt-2 text-brand-700 hover:text-brand-800" data-testid="forecast-detail-toggle" aria-expanded={showDetail}>
          {showDetail ? "Hide" : "Show"} all methods tested
        </button>
        {showDetail && (
          <table className="mt-2 w-full text-xs" data-testid="forecast-candidates">
            <thead><tr className="text-left text-neutral-500"><th className="py-1 font-medium">Method</th><th className="py-1 text-right font-medium">Typical miss</th></tr></thead>
            <tbody>
              {data.candidates.map((c) => (
                <tr key={c.key} className={cn("border-t border-neutral-200/70", c.key === method.key ? "text-neutral-950" : "text-neutral-600")}>
                  <td className="py-1">{c.name}{c.key === method.key ? " ✓" : ""}</td>
                  <td className="py-1 text-right tabular-nums">{formatINRCompact(c.mae_paise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="mt-2 text-xs text-neutral-500" data-testid="forecast-disclaimer">An estimate from your past billing only — not a commitment. It updates as you invoice.</p>
    </Panel>
  );
}

function AtRiskPanel({ rows, canOpenCustomers }: { rows: AtRiskCustomer[]; canOpenCustomers: boolean }) {
  return (
    <Panel testId="analytics-at-risk">
      <PanelTitle title="Customers at risk" sub="Simple rules: overdue payments, billing gaps, missed follow-ups, cold leads" />
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-200 p-5 text-sm text-neutral-600" data-testid="at-risk-empty">No customers match the at-risk rules right now.</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {rows.slice(0, 8).map((r) => {
            const body = (
              <>
                <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border", r.risk === "high" ? "border-red-500/30 bg-red-500/10" : "border-amber-500/30 bg-amber-500/10")}>
                  <AlertTriangle className={cn("size-4", r.risk === "high" ? "text-red-700" : "text-amber-700")} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm text-neutral-900">{r.name}</p>
                    <SegmentBadge segment={r.segment} />
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", r.risk === "high" ? "bg-red-500/15 text-red-800" : "bg-amber-500/10 text-amber-700")}>{r.risk === "high" ? "High risk" : "Watch"}</span>
                  </div>
                  <ul className="mt-1 space-y-0.5 text-xs text-neutral-600">{r.reasons.map((reason) => <li key={reason}>• {reason}</li>)}</ul>
                </div>
                {canOpenCustomers && <ArrowRight className="mt-1 size-3.5 shrink-0 text-neutral-500" />}
              </>
            );
            return canOpenCustomers ? (
              <Link key={r.customer_id} to={`/app/customers?customer=${r.customer_id}`} className="flex items-start gap-3 rounded-lg border border-neutral-200 bg-sunken/60 p-3 transition-colors hover:border-neutral-300" data-testid={`at-risk-${r.customer_id}`}>{body}</Link>
            ) : (
              <div key={r.customer_id} className="flex items-start gap-3 rounded-lg border border-neutral-200 bg-sunken/60 p-3" data-testid={`at-risk-${r.customer_id}`}>{body}</div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

export default function Analytics() {
  const me = useMe().data;
  const [months, setMonths] = useState<6 | 12>(12);
  const allowed = usePlanFeatures().has("analytics");
  const summaryQuery = useAnalyticsSummary(months, allowed === true);
  const forecastQuery = useForecast(allowed === true);
  const riskQuery = useAtRisk(allowed === true);
  if (!me) return null;
  const role = me.user.role;
  const canAskSales = role === "owner" || role === "admin";

  if (role === "staff") {
    return (
      <div>
        <ReportsTabs />
        <PageHeader eyebrow="Reports" title="Sales analytics" />
        <Panel testId="analytics-role-restricted" className="flex items-start gap-3">
          <Lock className="mt-0.5 size-4 text-neutral-600" />
          <div>
            <p className="text-sm font-medium text-neutral-900">Sales analytics needs finance access</p>
            <p className="mt-1 text-xs text-neutral-600">Your Staff role covers customers and follow-ups. Ask an owner or admin if you need billing figures.</p>
          </div>
        </Panel>
      </div>
    );
  }

  if (allowed === false) {
    return (
      <div>
        <ReportsTabs />
        <PageHeader eyebrow="Reports" title="Sales analytics" />
        <PlanLocked feature="analytics" title="Sales analytics" testId="analytics-plan-locked"
          description="12-month trends against last year, a forecast tested on your own history, what's selling, lead-source conversion and customers at risk of slipping. Your invoices and payments stay in Finance and Reports on every plan." />
      </div>
    );
  }

  const data = summaryQuery.data;
  const chart = (data?.months ?? []).map((m) => ({
    month: `${monthLabel(m.month)}${m.partial ? "*" : ""}`,
    billed: m.billed_paise / 100,
    previous: m.previous_year_billed_paise / 100,
    collected: m.collected_paise / 100,
  }));
  const hasPreviousYear = (data?.months ?? []).some((m) => m.previous_year_billed_paise > 0);
  // The 3D chart: billed months, then the forecast (whose first month is the current one, still running).
  const forecastMonths = forecastQuery.data?.status === "ok" ? forecastQuery.data.forecast : [];
  // Months before the first invoice are left out, so a new business doesn't open on a row of empty months.
  const firstBilled = (data?.months ?? []).findIndex((m) => m.billed_paise > 0);
  const months3d: ChartMonth[] = (data?.months ?? []).slice(Math.max(0, firstBilled)).map((m) => ({ key: m.month, short: monthLabel(m.month), long: monthLabel(m.month, true), billed: m.billed_paise, partial: m.partial }));
  for (const f of forecastMonths) {
    const forecast = { expected: f.expected_paise, low: f.low_paise, high: f.high_paise };
    const same = months3d.find((m) => m.key === f.month);
    if (same) same.forecast = forecast;
    else months3d.push({ key: f.month, short: monthLabel(f.month), long: monthLabel(f.month, true), forecast });
  }
  const svcMax = Math.max(1, ...(data?.services ?? []).map((s) => s.taxable_paise));
  const empty = data && data.kpis.window_billed_paise === 0 && data.kpis.billed_fy_paise === 0;

  return (
    <div>
      <ReportsTabs />
      <PageHeader eyebrow="Reports"
        title="Sales analytics"
        description="Trends, comparisons and what's selling — calculated from your own invoices, payments and customers."
        actions={
          <>
            <div className="flex rounded-lg border border-neutral-200 p-0.5" data-testid="analytics-range">
              {RANGES.map((r) => (
                <button key={r.key} type="button" onClick={() => setMonths(r.key)} data-testid={`analytics-range-${r.key}m`} data-active={months === r.key} className={cn("rounded-md px-3 py-1.5 text-xs font-medium transition-colors", months === r.key ? "bg-neutral-200 text-brand-700" : "text-neutral-600 hover:text-neutral-900")}>{r.label}</button>
              ))}
            </div>
            {canAskSales && (
              <Link to={`/app/assistant?agent=sales&prompt=${encodeURIComponent("Explain my billing trend and forecast, and what I should do about it")}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5 border-neutral-300")} data-testid="analytics-ask-ai">
                <Sparkles className="size-3.5 text-teal-700" /> Ask the Sales Analyst
              </Link>
            )}
          </>
        }
      />

      {summaryQuery.isError && <Panel className="mb-6 text-sm text-red-700" testId="analytics-error">Couldn't load analytics. Please refresh the page.</Panel>}
      {!data ? (
        <Panel testId="analytics-loading"><p className="text-sm text-neutral-500">Loading analytics…</p></Panel>
      ) : (
        <>
          {empty && (
            <Panel testId="analytics-empty" className="mb-6 flex items-start gap-3">
              <BarChart3 className="mt-0.5 size-4 text-brand-700" />
              <div>
                <p className="text-sm font-medium text-neutral-900">No billing to analyse yet</p>
                <p className="mt-1 text-xs text-neutral-600">Create and send invoices in Finance — this page fills in automatically.</p>
              </div>
              <Link to="/app/finance" className="ml-auto text-xs text-brand-700 hover:text-brand-800">Open Finance</Link>
            </Panel>
          )}
          <KpiCards k={data.kpis} />

          {!empty && !inSignedInApp() && (
            <Panel className="mt-6" testId="analytics-3d">
              <PanelTitle title="Billing, month by month" sub={`${forecastMonths.length ? "Dashed blocks are the forecast. " : ""}Drag to turn the chart, and tap a month to read it.`} />
              <SalesChart3D months={months3d} ready={!forecastQuery.isPending} />
            </Panel>
          )}

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <Panel className="xl:col-span-2" testId="analytics-revenue-comparison">
              <PanelTitle title="Billing by month" sub={`${hasPreviousYear ? "Compared with the same month last year · " : ""}* current month to date`} />
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chart} margin={CHART_MARGIN} barGap={2}>
                    <CartesianGrid stroke={chartColors.grid} vertical={false} />
                    <XAxis dataKey="month" stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={11} />
                    <YAxis stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={11} tickFormatter={axisTick} width={60} />
                    <Tooltip cursor={CHART_CURSOR} content={rupeeTooltip} />
                    {hasPreviousYear && <Bar animationDuration={450} dataKey="previous" name="Same month last year" fill={chartColors.previous} radius={BAR_RADIUS} maxBarSize={16} />}
                    <Bar animationDuration={450} dataKey="billed" name="Billed" fill={chartColors.revenue} radius={BAR_RADIUS} maxBarSize={16} />
                    <Line animationDuration={450} dataKey="collected" name="Collected" stroke={chartColors.profit} strokeWidth={2} dot={LINE_DOT} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 flex flex-wrap gap-4 text-xs text-neutral-600">
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: chartColors.revenue }} />Billed (by invoice date)</span>
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: chartColors.profit }} />Collected (by payment date)</span>
                {hasPreviousYear && <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-neutral-400" />Same month last year</span>}
              </div>
            </Panel>
            <Panel testId="analytics-top-clients">
              <PanelTitle title="Top customers" sub={`By billing · ${months === 6 ? "last 6 months" : "last 12 months"}`} />
              {data.top_customers.length === 0 ? <p className="text-sm text-neutral-500">No billed customers in this period.</p> : (
                <div className="flex flex-col gap-3">
                  {data.top_customers.map((c, i) => (
                    <div key={c.customer_id} className="flex items-center gap-3" data-testid={`top-client-${c.customer_id}`}>
                      <span className="w-4 tabular-nums text-xs text-neutral-500">{i + 1}</span>
                      <span className="grid size-8 place-items-center rounded-lg bg-neutral-200 text-xs font-semibold text-neutral-800">{initials(c.name)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-neutral-900">{c.name}</p>
                        <p className="text-xs text-neutral-500">{c.invoices} invoice{c.invoices === 1 ? "" : "s"} · last {formatDate(c.last_invoice_date)}{c.outstanding_paise > 0 ? ` · ${formatINRCompact(c.outstanding_paise)} due` : ""}</p>
                      </div>
                      <p className="tabular-nums text-sm text-neutral-800">{formatINRCompact(c.billed_paise)}</p>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_1.4fr]">
            <Panel testId="analytics-by-service">
              <PanelTitle title="What's selling" sub="Taxable value by invoice line · this period" />
              {data.services.length === 0 ? <p className="text-sm text-neutral-500">No invoice lines in this period.</p> : (
                <div className="flex flex-col gap-4">
                  {data.services.map((s) => (
                    <div key={s.name} data-testid={`service-${s.name}`}>
                      <div className="mb-1 flex justify-between gap-3 text-xs"><span className="truncate text-neutral-700">{s.name}</span><span className="shrink-0 tabular-nums text-neutral-600">{formatINRCompact(s.taxable_paise)} · {s.share_pct}%</span></div>
                      <div className="h-2 overflow-hidden rounded-full bg-neutral-200">
                        <motion.div initial={BAR_ENTER} animate={{ width: `${(s.taxable_paise / svcMax) * 100}%` }} transition={BAR_TRANSITION} className="h-full rounded-full bg-gradient-to-r from-brand-600 to-teal-600" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-6 border-t border-neutral-200 pt-4" data-testid="analytics-lead-sources">
                <p className="eyebrow mb-3">Lead sources · conversion to paying</p>
                {data.lead_sources.length === 0 ? <p className="text-xs text-neutral-500">Add customers with a source to see where business comes from.</p> : (
                  <table className="w-full text-xs">
                    <tbody>
                      {data.lead_sources.map((l) => (
                        <tr key={l.source} className="border-t border-neutral-200/60 first:border-0">
                          <td className="py-1.5 text-neutral-700">{l.source}</td>
                          <td className="py-1.5 text-right tabular-nums text-neutral-600">{l.paying}/{l.customers}</td>
                          <td className="w-16 py-1.5 text-right tabular-nums text-neutral-800">{l.conversion_pct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </Panel>
            <ForecastPanel data={forecastQuery.data} isPending={forecastQuery.isPending} />
          </div>

          <div className="mt-6">
            <AtRiskPanel rows={riskQuery.data ?? []} canOpenCustomers={role !== "accountant"} />
          </div>
        </>
      )}
    </div>
  );
}
