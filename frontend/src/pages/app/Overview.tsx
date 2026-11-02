import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { TrendingUp, Wallet, Receipt, PiggyBank, ArrowRight, Phone, Mail, CalendarClock, IndianRupee } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AgentIcon, ChartTooltipBox, PageHeader, Panel, PanelTitle, SampleNote, StatCard, StatusBadge, chartColors, stagger } from "@/components/common";
import { buttonVariants } from "@/components/ui/button";
import { agents, demoApi, financeSummary, recommendations, useDemo } from "@/lib/demo-data";
import { formatDate, formatINR, formatINR0, formatINRCompact } from "@/lib/format";
import { cn } from "@/lib/utils";

const fuIcon = { call: Phone, email: Mail, meeting: CalendarClock, payment: IndianRupee };

export default function Overview() {
  const org = useDemo("organization", demoApi.organization);
  const monthly = useDemo("monthly", demoApi.monthly);
  const invoices = useDemo("invoices", demoApi.invoices);
  const followUps = useDemo("followUps", demoApi.followUps);
  const s = financeSummary();
  const today = followUps.filter((f) => f.due_date === org.as_of);
  const chart = monthly.map((m) => ({ month: m.month, revenue: m.revenue_paise / 100, expenses: m.expenses_paise / 100 }));

  return (
    <div>
      <PageHeader
        eyebrow={`Overview · as of ${formatDate(org.as_of)}`}
        title={`Good morning, ${org.owner_name.split(" ")[0]}`}
        description={`Here's how ${org.name} is doing in March, ${org.fy_label}. All figures are sample data.`}
        actions={<Link to="/app/finance" data-testid="overview-go-finance" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5 border-slate-700")}>Open finance <ArrowRight className="size-3.5" /></Link>}
      />

      <motion.div variants={stagger} initial="hidden" animate="show" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard testId="kpi-monthly-revenue" label="Revenue · this month" value={formatINR0(s.revenue_month_paise)} icon={TrendingUp} hint={`Last month ${formatINRCompact(s.revenue_last_month_paise)}`} delta="Month to date" tone="neutral" />
        <StatCard testId="kpi-outstanding" label="Outstanding" value={formatINR0(s.outstanding_paise)} icon={Wallet} delta={`${formatINRCompact(s.overdue_paise)} overdue`} tone="warn" />
        <StatCard testId="kpi-expenses" label="Expenses · this month" value={formatINR0(s.expenses_month_paise)} icon={Receipt} hint="Salaries & rent paid" />
        <StatCard testId="kpi-profit" label="Profit · this month" value={formatINR0(s.profit_month_paise)} icon={PiggyBank} delta={s.profit_month_paise < 0 ? "Early-month dip" : "On track"} tone={s.profit_month_paise < 0 ? "down" : "up"} hint={`FY ${formatINRCompact(s.fy_profit_paise)}`} />
      </motion.div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2" testId="overview-revenue-chart">
          <PanelTitle title="Revenue vs expenses" sub={`${org.fy_label} · monthly · March is month to date`} right={<SampleNote>Sample data</SampleNote>} />
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chart} margin={{ left: -8, right: 8, top: 8 }}>
                <defs>
                  <linearGradient id="gRev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={chartColors.revenue} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={chartColors.revenue} stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gExp" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={chartColors.expense} stopOpacity={0.14} />
                    <stop offset="100%" stopColor={chartColors.expense} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={chartColors.grid} vertical={false} />
                <XAxis dataKey="month" stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={12} />
                <YAxis stroke={chartColors.axis} tickLine={false} axisLine={false} fontSize={11} tickFormatter={(v: number) => formatINRCompact(v * 100)} width={60} />
                <Tooltip
                  cursor={{ stroke: "#334155" }}
                  content={({ active, payload, label }) =>
                    active && payload?.length ? (
                      <ChartTooltipBox title={String(label)} rows={payload.map((p) => ({ label: String(p.name), value: formatINR0(Number(p.value) * 100), color: String(p.color) }))} />
                    ) : null
                  }
                />
                <Area type="monotone" dataKey="revenue" name="Revenue" stroke={chartColors.revenue} strokeWidth={2} fill="url(#gRev)" />
                <Area type="monotone" dataKey="expenses" name="Expenses" stroke={chartColors.expense} strokeWidth={1.5} fill="url(#gExp)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel testId="overview-ai-recommendations" className="bg-gradient-to-b from-violet-500/[0.06] to-[#111827]">
          <PanelTitle title="AI recommendations" sub="Sample insights — live AI arrives in Phase 5" />
          <div className="flex flex-col gap-3">
            {recommendations.map((r) => (
              <div key={r.id} className="rounded-xl border border-slate-800 bg-[#0F172A]/70 p-3.5" data-testid={`recommendation-${r.id}`}>
                <div className="flex items-start gap-3">
                  <AgentIcon agent={r.agent} className="size-8" />
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-500">{agents.find((a) => a.key === r.agent)?.name} · {r.impact}</p>
                    <p className="text-sm font-medium text-slate-100">{r.title}</p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">{r.detail}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <Link to="/app/assistant" data-testid="overview-open-assistant" className="mt-4 inline-flex items-center gap-1.5 text-xs text-sky-300 hover:text-sky-200">Open AI Assistant <ArrowRight className="size-3" /></Link>
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Panel testId="overview-recent-invoices">
          <PanelTitle title="Recent invoices" sub="Latest 5" right={<Link to="/app/finance" className="text-xs text-sky-300 hover:text-sky-200" data-testid="overview-all-invoices-link">View all</Link>} />
          <div className="divide-y divide-slate-800/80">
            {invoices.slice(0, 5).map((i) => (
              <div key={i.id} className="flex items-center gap-3 py-3" data-testid={`overview-invoice-${i.id}`}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-slate-100">{i.customer_name}</p>
                  <p className="font-mono text-[11px] text-slate-500">{i.number} · due {formatDate(i.due_date)}</p>
                </div>
                <StatusBadge status={i.status} />
                <p className="w-28 text-right font-mono text-sm text-slate-100">{formatINR(i.total_paise)}</p>
              </div>
            ))}
          </div>
        </Panel>

        <Panel testId="overview-followups">
          <PanelTitle title="Follow-ups due today" sub={`${today.length} tasks · ${formatDate(org.as_of)}`} />
          <div className="flex flex-col gap-2.5">
            {today.map((f) => {
              const Icon = fuIcon[f.type];
              return (
                <div key={f.id} className="flex items-start gap-3 rounded-lg border border-slate-800 bg-[#0F172A]/60 p-3" data-testid={`followup-${f.id}`}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-800/70"><Icon className="size-4 text-slate-300" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-100">{f.customer_name}</p>
                    <p className="text-xs text-slate-400">{f.note}</p>
                  </div>
                  <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium capitalize", f.priority === "high" ? "bg-red-500/10 text-red-300" : f.priority === "medium" ? "bg-amber-500/10 text-amber-300" : "bg-slate-500/10 text-slate-400")}>{f.priority}</span>
                </div>
              );
            })}
          </div>
        </Panel>
      </div>
    </div>
  );
}
