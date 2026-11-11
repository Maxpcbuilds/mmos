import { useMemo } from "react";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { TrendingUp, Wallet, Receipt, PiggyBank, ArrowRight, CalendarClock, CheckCircle2, Circle } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AgentIcon, ChartTooltipBox, PageHeader, Panel, PanelTitle, SampleNote, StatCard, StatusBadge, chartColors, stagger } from "@/components/common";
import { buttonVariants } from "@/components/ui/button";
import { agents, demoApi, financeSummary, recommendations, useDemo } from "@/lib/demo-data";
import { formatDate, formatINR, formatINR0, formatINRCompact } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMe } from "@/lib/auth";
import type { MeOut } from "@/lib/auth";
import { useCustomers } from "@/lib/customers";

const REVENUE_CHART_MARGIN = { left: -8, right: 8, top: 8 };
const REVENUE_CHART_CURSOR = { stroke: "#334155" };

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function YourBusiness({ me }: { me: MeOut }) {
  const { data: customers = [], isPending } = useCustomers();
  const org = me.organization;
  const upcoming = customers
    .filter((c) => c.next_follow_up && c.segment !== "inactive")
    .sort((x, y) => (x.next_follow_up ?? "").localeCompare(y.next_follow_up ?? ""))
    .slice(0, 5);
  const steps = [
    { id: "account", label: "Create your account", done: true, to: "/app/settings" },
    { id: "verify", label: "Verify your email", done: me.user.email_verified, to: "/app/overview" },
    { id: "profile", label: "Complete business profile (state, address)", done: !!(org.state_code && org.address), to: "/app/settings" },
    { id: "customer", label: "Add your first customer", done: customers.length > 0, to: "/app/customers" },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <div className="mb-10 grid gap-6 xl:grid-cols-[1fr_1.3fr]">
      <Panel testId="overview-getting-started">
        <PanelTitle title="Getting started" sub={`${doneCount} of ${steps.length} done`} />
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-slate-800">
          <div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-violet-400 transition-[width] duration-500" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
        </div>
        <div className="flex flex-col gap-2">
          {steps.map((s) => (
            <Link key={s.id} to={s.to} data-testid={`setup-step-${s.id}`} data-done={s.done} className="group flex items-center gap-3 rounded-lg border border-slate-800 bg-[#0F172A]/60 px-3 py-2.5 transition-colors hover:border-slate-700">
              {s.done ? <CheckCircle2 className="size-4 text-emerald-300" /> : <Circle className="size-4 text-slate-600" />}
              <span className={cn("flex-1 text-sm", s.done ? "text-slate-500 line-through" : "text-slate-100")}>{s.label}</span>
              {!s.done && <ArrowRight className="size-3.5 text-slate-500 transition-transform group-hover:translate-x-0.5" />}
            </Link>
          ))}
        </div>
      </Panel>
      <Panel testId="overview-followups">
        <PanelTitle
          title="Upcoming follow-ups"
          sub={isPending ? "Loading…" : `${customers.length} customer${customers.length === 1 ? "" : "s"} · ${upcoming.length} with a follow-up date`}
          right={<Link to="/app/customers" className="text-xs text-sky-300 hover:text-sky-200" data-testid="overview-customers-link">Customers</Link>}
        />
        {upcoming.length ? (
          <div className="flex flex-col gap-2.5">
            {upcoming.map((c) => {
              const due = c.next_follow_up ?? "";
              const overdue = due < me.today;
              const isToday = due === me.today;
              return (
                <div key={c.id} className="flex items-center gap-3 rounded-lg border border-slate-800 bg-[#0F172A]/60 p-3" data-testid={`followup-${c.id}`}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-800/70"><CalendarClock className="size-4 text-slate-300" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-slate-100">{c.name}</p>
                    <p className="text-xs text-slate-400">{c.contact_person} · {c.phone}</p>
                  </div>
                  <span className={cn("rounded-full px-2 py-0.5 font-mono text-[10.5px]", overdue ? "bg-red-500/10 text-red-300" : isToday ? "bg-amber-500/10 text-amber-300" : "bg-slate-500/10 text-slate-300")}>
                    {overdue ? "Overdue · " : isToday ? "Today · " : ""}{formatDate(due)}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-slate-800 p-5" data-testid="overview-followups-empty">
            <p className="text-sm text-slate-300">No follow-ups scheduled yet.</p>
            <p className="text-xs text-slate-500">Set a “Next follow-up” date on a customer and it will show up here.</p>
          </div>
        )}
      </Panel>
    </div>
  );
}

export default function Overview() {
  const me = useMe().data;
  const org = useDemo("organization", demoApi.organization);
  const monthly = useDemo("monthly", demoApi.monthly);
  const invoices = useDemo("invoices", demoApi.invoices);
  const s = useMemo(() => financeSummary(), []);
  const chart = useMemo(() => monthly.map((month) => ({ month: month.month, revenue: month.revenue_paise / 100, expenses: month.expenses_paise / 100 })), [monthly]);
  if (!me) return null;

  return (
    <div>
      <PageHeader
        eyebrow={`Overview · ${formatDate(me.today)} · ${me.organization.fy_label}`}
        title={`${greeting()}, ${me.user.name.split(" ")[0]}`}
        description={`Here's where ${me.organization.name} stands today.`}
        actions={<Link to="/app/customers" data-testid="overview-go-customers" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5 border-slate-700")}>Open customers <ArrowRight className="size-3.5" /></Link>}
      />

      {me.user.role === 'accountant' ? <Panel testId="accountant-workspace" className="mb-6"><PanelTitle title="Your accountant workspace" sub="Business profile is read-only. Finance and accounting tools arrive in Phase 4." /></Panel> : <YourBusiness me={me} />}

      <div className="mb-4 flex flex-wrap items-center gap-3 border-t border-slate-800 pt-6" data-testid="overview-sample-divider">
        <h2 className="font-heading text-lg font-semibold text-slate-100">Preview of what's coming</h2>
        <SampleNote>Sample data for {org.name} — your real finance and AI insights arrive in Phases 4–5</SampleNote>
      </div>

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
              <AreaChart data={chart} margin={REVENUE_CHART_MARGIN}>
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
                  cursor={REVENUE_CHART_CURSOR}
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

      <div className="mt-6 grid gap-6">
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

      </div>
    </div>
  );
}
