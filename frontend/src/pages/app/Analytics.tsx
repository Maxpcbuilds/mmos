import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { TrendingUp, Users, Target, Repeat } from "lucide-react";
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltipBox, PageHeader, Panel, PanelTitle, PhaseTag, SampleNote, StatCard, chartColors, stagger } from "@/components/common";
import { demoApi, forecast, leadSources, revenueByService, topClients, useDemo } from "@/lib/demo-data";
import { formatINR0, formatINRCompact, initials } from "@/lib/format";
import { cn } from "@/lib/utils";

type ForecastTooltipProps = {
  active?: boolean;
  label?: string | number;
  payload?: ReadonlyArray<{ name?: string | number; value?: unknown; color?: string }>;
};

function renderForecastTooltip({ active, payload, label }: ForecastTooltipProps) {
  if (!active || !payload?.length) return null;
  const rows = payload
    .filter((p) => p.value != null && !Array.isArray(p.value))
    .map((p) => ({ label: String(p.name), value: formatINR0(Number(p.value) * 100), color: String(p.color) }));
  return <ChartTooltipBox title={String(label)} rows={rows} />;
}

const ranges = [
  { key: "6m", label: "Last 6 months", n: 6 },
  { key: "12m", label: "FY to date", n: 12 },
];
const COMPARISON_MARGIN = { left: -8, right: 4 };
const FORECAST_MARGIN = { left: -8, right: 8, top: 8 };
const CHART_CURSOR = { fill: "rgba(148,163,184,0.06)" };
const BAR_RADIUS: [number, number, number, number] = [4, 4, 0, 0];
const FORECAST_DOMAIN = ["dataMin - 50000", "dataMax + 50000"];
const LINE_DOT = { r: 3 };

export default function Analytics() {
  const monthly = useDemo("monthly", demoApi.monthly);
  const [range, setRange] = useState("12m");
  const n = ranges.find((r) => r.key === range)!.n;
  const data = useMemo(() => monthly.slice(-n).map((m) => ({ month: m.month, current: m.revenue_paise / 100, previous: m.prev_revenue_paise / 100 })), [monthly, n]);
  const full = useMemo(() => monthly.slice(0, 11), [monthly]); // completed months Apr–Feb
  const cur = useMemo(() => full.reduce((sum, month) => sum + month.revenue_paise, 0), [full]);
  const prev = useMemo(() => full.reduce((sum, month) => sum + month.prev_revenue_paise, 0), [full]);
  const growth = ((cur - prev) / prev) * 100;
  const svcMax = Math.max(...revenueByService.map((r) => r.revenue_paise));
  const fc = useMemo(() => forecast.map((f) => ({
    month: f.month,
    actual: f.actual_paise != null ? f.actual_paise / 100 : null,
    forecast: f.forecast_paise != null ? f.forecast_paise / 100 : null,
    band: f.low_paise != null && f.high_paise != null ? [f.low_paise / 100, f.high_paise / 100] : null,
  })), []);

  return (
    <div>
      <PageHeader
        eyebrow="AI Sales Analyst"
        title="Sales analytics"
        description="Trends, comparisons and what's selling. Completed months compared with the same months last financial year."
        actions={
          <div className="flex rounded-lg border border-slate-800 p-0.5" data-testid="analytics-range">
            {ranges.map((r) => (
              <button key={r.key} type="button" onClick={() => setRange(r.key)} data-testid={`analytics-range-${r.key}`} data-active={range === r.key} className={cn("rounded-md px-3 py-1.5 text-xs font-medium transition-colors", range === r.key ? "bg-[#1E293B] text-sky-300" : "text-slate-400 hover:text-slate-100")}>{r.label}</button>
            ))}
          </div>
        }
      />
      <motion.div variants={stagger} initial="hidden" animate="show" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard testId="analytics-growth" label="Growth vs last FY (Apr–Feb)" value={`${growth >= 0 ? "+" : ""}${growth.toFixed(1)}%`} icon={TrendingUp} tone="up" delta={formatINRCompact(cur)} hint={`vs ${formatINRCompact(prev)}`} />
        <StatCard testId="analytics-avg-month" label="Average monthly revenue" value={formatINR0(cur / full.length)} icon={Repeat} hint="Completed months" />
        <StatCard testId="analytics-active-clients" label="Active paying clients" value="9" icon={Users} hint="2 leads in pipeline" />
        <StatCard testId="analytics-win-rate" label="Proposal win rate" value="62%" icon={Target} hint="Sample metric" />
      </motion.div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2" testId="analytics-revenue-comparison">
          <PanelTitle title="Revenue by month" sub="This FY vs previous FY · March is month to date" right={<SampleNote>Sample data</SampleNote>} />
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={COMPARISON_MARGIN} barGap={2}>
                <CartesianGrid stroke={chartColors.grid} vertical={false} />
                <XAxis dataKey="month" stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={12} />
                <YAxis stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={11} tickFormatter={(v: number) => formatINRCompact(v * 100)} width={60} />
                <Tooltip cursor={CHART_CURSOR} content={({ active, payload, label }) => active && payload?.length ? <ChartTooltipBox title={String(label)} rows={payload.map((p) => ({ label: String(p.name), value: formatINR0(Number(p.value) * 100), color: String(p.color) }))} /> : null} />
                <Bar dataKey="previous" name="FY 2024-25" fill="#334155" radius={BAR_RADIUS} maxBarSize={18} />
                <Bar dataKey="current" name="FY 2025-26" fill={chartColors.revenue} radius={BAR_RADIUS} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel testId="analytics-top-clients">
          <PanelTitle title="Top clients" sub="By lifetime value" />
          <div className="flex flex-col gap-3">
            {topClients().map((c, i) => (
              <div key={c.id} className="flex items-center gap-3" data-testid={`top-client-${c.id}`}>
                <span className="w-4 font-mono text-xs text-slate-500">{i + 1}</span>
                <span className="grid size-8 place-items-center rounded-lg bg-slate-800 text-[11px] font-semibold text-slate-200">{initials(c.name)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-slate-100">{c.name}</p>
                  <p className="text-[11px] text-slate-500">{c.city}</p>
                </div>
                <p className="font-mono text-sm text-slate-200">{formatINRCompact(c.lifetime_value_paise)}</p>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_1.4fr]">
        <Panel testId="analytics-by-service">
          <PanelTitle title="Revenue by service" sub="FY 2025-26 to date" />
          <div className="flex flex-col gap-4">
            {revenueByService.map((r) => (
              <div key={r.service}>
                <div className="mb-1 flex justify-between text-xs"><span className="text-slate-300">{r.service}</span><span className="font-mono text-slate-400">{formatINRCompact(r.revenue_paise)}</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                  <motion.div initial={{ width: 0 }} animate={{ width: `${(r.revenue_paise / svcMax) * 100}%` }} transition={{ duration: 0.7, ease: "easeOut" }} className="h-full rounded-full bg-gradient-to-r from-sky-400 to-violet-400" />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-6 border-t border-slate-800 pt-4">
            <p className="eyebrow mb-3">Lead sources</p>
            <div className="flex flex-wrap gap-2">
              {leadSources.map((l) => <span key={l.source} className="rounded-lg border border-slate-800 bg-[#0F172A] px-2.5 py-1 text-xs text-slate-300">{l.source} <b className="ml-1 font-mono text-white">{l.count}</b></span>)}
            </div>
          </div>
        </Panel>
        <Panel testId="analytics-forecast" className="border-violet-500/20">
          <PanelTitle
            title="Revenue forecast"
            sub="Next 3 months with a likely range"
            right={<PhaseTag phase={6} label="Illustrative sample forecast — Planned" />}
          />
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={fc} margin={FORECAST_MARGIN}>
                <CartesianGrid stroke={chartColors.grid} vertical={false} />
                <XAxis dataKey="month" stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={12} />
                <YAxis stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={11} tickFormatter={(v: number) => formatINRCompact(v * 100)} width={60} domain={FORECAST_DOMAIN} />
                <Tooltip content={renderForecastTooltip} />
                <Area dataKey="band" name="Range" stroke="none" fill={chartColors.forecast} fillOpacity={0.12} connectNulls />
                <Line dataKey="actual" name="Actual" stroke={chartColors.revenue} strokeWidth={2} dot={LINE_DOT} connectNulls />
                <Line dataKey="forecast" name="Forecast" stroke={chartColors.forecast} strokeWidth={2} strokeDasharray="5 4" dot={LINE_DOT} connectNulls />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] text-slate-500" data-testid="forecast-disclaimer">Illustrative sample forecast — not a prediction. Statistical forecasting on your real data is planned for Phase 6. March shown at the Feb run-rate for continuity.</p>
        </Panel>
      </div>
    </div>
  );
}
