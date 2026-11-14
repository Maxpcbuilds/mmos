import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { TrendingUp, Wallet, Receipt, PiggyBank, ArrowRight, AlertTriangle, BellRing, CalendarClock, CheckCircle2, Circle, Sparkles } from "lucide-react";
import { useFinanceSummary, useInvoices, useReminderQueue } from "@/lib/finance";
import { monthLabel, useAnalyticsSummary, useAtRisk } from "@/lib/analytics";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltipBox, PageHeader, Panel, PanelTitle, StatusBadge, chartColors, stagger } from "@/components/common";
import { StatCard } from "@/components/StatCard";
import { buttonVariants } from "@/components/ui/button";
import { formatDate, formatINR, formatINR0, formatINRCompact } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMe } from "@/lib/auth";
import type { MeOut } from "@/lib/auth";
import { useCustomers } from "@/lib/customers";
import { usePlanFeatures } from "@/lib/billing";
import { PlanLocked } from "@/components/billing/PlanLocked";

const REVENUE_CHART_MARGIN = { left: -8, right: 8, top: 8 };
const REVENUE_CHART_CURSOR = { stroke: "#3A3F3F" };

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
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-neutral-800">
          <div className="h-full rounded-full bg-gradient-to-r from-mint-400 to-teal-400 transition-[width] duration-500" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
        </div>
        <div className="flex flex-col gap-2">
          {steps.map((s) => (
            <Link key={s.id} to={s.to} data-testid={`setup-step-${s.id}`} data-done={s.done} className="group flex items-center gap-3 rounded-lg border border-neutral-800 bg-sunken/60 px-3 py-2.5 transition-colors hover:border-neutral-700">
              {s.done ? <CheckCircle2 className="size-4 text-emerald-300" /> : <Circle className="size-4 text-neutral-600" />}
              <span className={cn("flex-1 text-sm", s.done ? "text-neutral-500 line-through" : "text-neutral-100")}>{s.label}</span>
              {!s.done && <ArrowRight className="size-3.5 text-neutral-500 transition-transform group-hover:translate-x-0.5" />}
            </Link>
          ))}
        </div>
      </Panel>
      <Panel testId="overview-followups">
        <PanelTitle
          title="Upcoming follow-ups"
          sub={isPending ? "Loading…" : `${customers.length} customer${customers.length === 1 ? "" : "s"} · ${upcoming.length} with a follow-up date`}
          right={<Link to="/app/customers" className="text-xs text-mint-300 hover:text-mint-200" data-testid="overview-customers-link">Customers</Link>}
        />
        {upcoming.length ? (
          <div className="flex flex-col gap-2.5">
            {upcoming.map((c) => {
              const due = c.next_follow_up ?? "";
              const overdue = due < me.today;
              const isToday = due === me.today;
              return (
                <div key={c.id} className="flex items-center gap-3 rounded-lg border border-neutral-800 bg-sunken/60 p-3" data-testid={`followup-${c.id}`}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-neutral-800/70"><CalendarClock className="size-4 text-neutral-300" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-neutral-100">{c.name}</p>
                    <p className="text-xs text-neutral-400">{c.contact_person} · {c.phone}</p>
                  </div>
                  <span className={cn("rounded-full px-2 py-0.5 font-mono text-[10.5px]", overdue ? "bg-red-500/10 text-red-300" : isToday ? "bg-amber-500/10 text-amber-300" : "bg-neutral-500/10 text-neutral-300")}>
                    {overdue ? "Overdue · " : isToday ? "Today · " : ""}{formatDate(due)}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-neutral-800 p-5" data-testid="overview-followups-empty">
            <p className="text-sm text-neutral-300">No follow-ups scheduled yet.</p>
            <p className="text-xs text-neutral-500">Set a “Next follow-up” date on a customer and it will show up here.</p>
          </div>
        )}
      </Panel>
    </div>
  );
}

function CollectionsStrip() {
  const { data: queue } = useReminderQueue();
  if (!queue || queue.items.length === 0) return null;
  return (
    <Panel testId="overview-collections" className="mb-6 flex flex-wrap items-center gap-4 border-red-500/20 bg-gradient-to-r from-red-500/[0.06] to-surface py-4">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-red-500/30 bg-red-500/10"><BellRing className="size-4 text-red-300" /></span>
      <div className="min-w-[12rem] flex-1">
        <p className="text-sm font-medium text-neutral-100">
          {queue.overdue_count > 0 ? `${formatINR(queue.overdue_paise)} overdue across ${queue.overdue_count} invoice${queue.overdue_count === 1 ? "" : "s"}` : "No overdue invoices"}
        </p>
        <p className="text-xs text-neutral-400">{queue.due_soon_count > 0 ? `${formatINR(queue.due_soon_paise)} more falls due in the next ${queue.due_soon_window_days} days.` : "Nothing else falls due this week."}</p>
      </div>
      <Link to="/app/finance?tab=reminders" data-testid="overview-open-reminders" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5 border-neutral-700")}>Payment reminders <ArrowRight className="size-3.5" /></Link>
    </Panel>
  );
}

function BusinessPerformance({ me }: { me: MeOut }) {
  const summary = useAnalyticsSummary(6).data;
  const finance = useFinanceSummary().data;
  const analyticsOn = usePlanFeatures().has("analytics");
  const atRisk = useAtRisk(analyticsOn === true).data ?? [];
  const { data: invoices = [], isPending: invoicesPending } = useInvoices();
  if (!summary) return <Panel testId="overview-performance-loading"><p className="text-sm text-neutral-500">Loading business performance…</p></Panel>;
  const months = summary.months;
  const current = months[months.length - 1];
  const previous = months[months.length - 2];
  const netCash = current.collected_paise - current.expenses_paise;
  const chart = months.map((m) => ({ month: `${monthLabel(m.month)}${m.partial ? "*" : ""}`, billed: m.billed_paise / 100, expenses: m.expenses_paise / 100 }));
  const canOpenCustomers = me.user.role !== "accountant";

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3 border-t border-neutral-800 pt-6" data-testid="overview-performance-divider">
        <h2 className="font-heading text-lg font-semibold text-neutral-100">Business performance</h2>
        <span className="text-[11px] text-neutral-500">Live from your invoices, payments and expenses · {monthLabel(current.month, true)} to date</span>
      </div>

      <motion.div variants={stagger} initial="hidden" animate="show" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard testId="kpi-monthly-revenue" label="Billed · this month" value={formatINR0(current.billed_paise)} icon={TrendingUp} delta="Month to date" tone="neutral" hint={previous ? `Last month ${formatINRCompact(previous.billed_paise)}` : undefined} />
        <StatCard testId="kpi-outstanding" label="Outstanding" value={formatINR0(finance?.outstanding_paise ?? 0)} icon={Wallet} delta={`${formatINRCompact(finance?.overdue_paise ?? 0)} overdue`} tone={(finance?.overdue_paise ?? 0) > 0 ? "warn" : "neutral"} />
        <StatCard testId="kpi-expenses" label="Expenses · this month" value={formatINR0(current.expenses_paise)} icon={Receipt} hint={previous ? `Last month ${formatINRCompact(previous.expenses_paise)}` : undefined} />
        <StatCard testId="kpi-profit" label="Net cash · this month" value={formatINR0(netCash)} icon={PiggyBank} delta={`${formatINRCompact(current.collected_paise)} collected`} tone={netCash < 0 ? "down" : "up"} hint="Collected minus expenses" />
      </motion.div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2" testId="overview-revenue-chart">
          <PanelTitle title="Billed vs expenses" sub="Last 6 months · * current month to date" right={<Link to="/app/analytics" className="text-xs text-mint-300 hover:text-mint-200" data-testid="overview-analytics-link">Sales analytics</Link>} />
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
                <Area animationDuration={450} type="monotone" dataKey="billed" name="Billed" stroke={chartColors.revenue} strokeWidth={2} fill="url(#gRev)" />
                <Area animationDuration={450} type="monotone" dataKey="expenses" name="Expenses" stroke={chartColors.expense} strokeWidth={1.5} fill="url(#gExp)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel testId="overview-needs-attention" className="bg-gradient-to-b from-teal-500/[0.06] to-surface">
          <PanelTitle title="Needs attention" sub="Rule-based checks on payments, billing gaps and follow-ups" />
          {analyticsOn === false ? (
            <PlanLocked compact feature="analytics" title="At-risk customers" description="See which customers are slipping before you lose them." testId="overview-attention-locked" />
          ) : atRisk.length === 0 ? (
            <p className="rounded-xl border border-dashed border-neutral-800 p-4 text-sm text-neutral-400" data-testid="overview-attention-empty">Nothing needs attention right now.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {atRisk.slice(0, 3).map((r) => {
                const content = (
                  <div className="flex items-start gap-3">
                    <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg border", r.risk === "high" ? "border-red-500/30 bg-red-500/10" : "border-amber-500/30 bg-amber-500/10")}>
                      <AlertTriangle className={cn("size-4", r.risk === "high" ? "text-red-300" : "text-amber-300")} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-neutral-100">{r.name}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-neutral-400">{r.reasons.join(" · ")}</p>
                    </div>
                  </div>
                );
                return canOpenCustomers ? (
                  <Link key={r.customer_id} to={`/app/customers?customer=${r.customer_id}`} className="rounded-xl border border-neutral-800 bg-sunken/70 p-3.5 transition-colors hover:border-neutral-700" data-testid={`attention-${r.customer_id}`}>{content}</Link>
                ) : (
                  <div key={r.customer_id} className="rounded-xl border border-neutral-800 bg-sunken/70 p-3.5" data-testid={`attention-${r.customer_id}`}>{content}</div>
                );
              })}
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1">
            <Link to="/app/analytics" className="inline-flex items-center gap-1.5 text-xs text-mint-300 hover:text-mint-200" data-testid="overview-open-analytics">All at-risk customers <ArrowRight className="size-3" /></Link>
            <Link to={`/app/assistant?agent=business&prompt=${encodeURIComponent("What needs my attention this week?")}`} data-testid="overview-open-assistant" className="inline-flex items-center gap-1.5 text-xs text-teal-300 hover:text-teal-200"><Sparkles className="size-3" /> Ask the AI <ArrowRight className="size-3" /></Link>
          </div>
        </Panel>
      </div>

      <div className="mt-6 grid gap-6">
        <Panel testId="overview-recent-invoices">
          <PanelTitle title="Recent invoices" sub="Latest 5" right={<Link to="/app/finance" className="text-xs text-mint-300 hover:text-mint-200" data-testid="overview-all-invoices-link">View all</Link>} />
          {invoicesPending ? <p className="py-3 text-sm text-neutral-500">Loading invoices…</p> : invoices.length === 0 ? (
            <p className="py-3 text-sm text-neutral-500" data-testid="overview-invoices-empty">No invoices yet — create one in Finance.</p>
          ) : (
            <div className="divide-y divide-neutral-800/80">
              {invoices.slice(0, 5).map((i) => (
                <div key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-3 sm:flex-nowrap" data-testid={`overview-invoice-${i.id}`}>
                  <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                    <p className="truncate text-sm text-neutral-100">{i.customer_name}</p>
                    <p className="font-mono text-[11px] text-neutral-500">{i.number} · due {formatDate(i.due_date)}</p>
                  </div>
                  <StatusBadge status={i.status} />
                  <p className="ml-auto text-right font-mono text-sm text-neutral-100 sm:ml-0 sm:w-28">{formatINR(i.total_paise)}</p>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

export default function Overview() {
  const me = useMe().data;
  if (!me) return null;

  return (
    <div>
      <PageHeader
        eyebrow={`Overview · ${formatDate(me.today)} · ${me.organization.fy_label}`}
        title={`${greeting()}, ${me.user.name.split(" ")[0]}`}
        description={`Here's where ${me.organization.name} stands today.`}
        actions={<Link to="/app/customers" data-testid="overview-go-customers" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5 border-neutral-700")}>Open customers <ArrowRight className="size-3.5" /></Link>}
      />

      {me.user.role !== "staff" && <CollectionsStrip />}

      {me.user.role === 'accountant' ? <Panel testId="accountant-workspace" className="mb-6"><PanelTitle title="Your accountant workspace" sub="Business profile is read-only. Invoices, payments, expenses and payment reminders are in Finance." right={<Link to="/app/finance" className="text-xs text-mint-300 hover:text-mint-200" data-testid="accountant-finance-link">Open Finance</Link>} /></Panel> : <YourBusiness me={me} />}

      {me.user.role !== "staff" && <BusinessPerformance me={me} />}
    </div>
  );
}
