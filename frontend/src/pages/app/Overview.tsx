// Home, in the Lime Night design: the business's command centre. One screen that answers "how am I doing, and what
// needs me today?", built only from figures the server has already worked out (nothing here does the sums itself):
// - Header: "HOME · weekday date · FY", a big greeting, "Here's where <business> stands today.", Add customer / New invoice.
// - A brand-new business sees only the setup steps.
// - After that: "Finish setting up" while steps remain; a coral card when money is overdue; four figure cards (this
//   month's sales, expenses and profit from the profit-and-loss report, each compared with the same dates last month,
//   and active customers); the sales chart; the AI Business Manager's card (plain facts from those figures, and a box
//   that asks the AI); then To do today, Recent activity and Where the money goes.
// What each person sees follows their role: staff never see money, accountants never open Customers.
import { useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import {
  ArrowRight, BadgeCheck, BellRing, CalendarClock, CheckCircle2, ChevronDown, ChevronRight, Circle, FileText,
  IndianRupee, PhoneCall, Plus, Receipt, Sparkles, TrendingUp, UserPlus, Users, Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { WALK_IN_ID, useInvoices, useReminderQueue } from "@/lib/finance";
import type { InvoiceOut, ReminderChannel, ReminderQueue } from "@/lib/finance";
import { useAnalyticsSummary } from "@/lib/analytics";
import type { MonthPoint } from "@/lib/analytics";
import { useReport } from "@/lib/reports";
import type { ReportOut } from "@/lib/reports";
import { usePlanFeatures } from "@/lib/billing";
import { usePaymentClaims, usePaymentSettings } from "@/lib/payments";
import type { PaymentClaimOut } from "@/lib/payments";
import { useCustomers } from "@/lib/customers";
import type { CustomerOut } from "@/lib/customers";
import { errorMessage, useMe } from "@/lib/auth";
import type { MeOut, MessageOut } from "@/lib/auth";
import { apiPost } from "@/lib/api";
import { buttonVariants } from "@/components/ui/button";
import { formatDate, formatINR, formatINR0 } from "@/lib/format";
import { cn } from "@/lib/utils";
import { daysText, msg, useLang, useT } from "@/lib/i18n";
import type { Lang, Translate } from "@/lib/i18n";

const LOCALE: Record<Lang, string> = { en: "en-IN", ta: "ta-IN", ml: "ml-IN", hi: "hi-IN" };

type Tone = "red" | "amber" | "brand" | "sky" | "neutral";
// Icon tiles in the "To do today" list: the status tints (a payment someone says they've made is good news).
const TONE: Record<Tone, string> = {
  red: "bg-bad-bg text-bad",
  amber: "bg-warn-bg text-warn",
  brand: "bg-ok-bg text-ok",
  sky: "bg-info-bg text-info",
  neutral: "bg-neu-bg text-neu",
};

interface Task { id: string; tone: Tone; icon: LucideIcon; title: string; detail: string; action: string; to: string }
interface SetupStep { id: string; title: string; detail: string; done: boolean; action: string; to?: string; onAction?: () => void; busy?: boolean }

function greetingKey(): string {
  const h = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  return h < 12 ? msg("Good morning, {name}") : h < 17 ? msg("Good afternoon, {name}") : msg("Good evening, {name}");
}

/** A month key ("2026-11") as "November" / "Nov" in the language on screen. */
function monthName(key: string, lang: Lang, style: "long" | "short"): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { month: style, timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`));
}

const utcDay = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);

/** Everything that needs the person today, most urgent first. Grouped, so one slow payer is one line, not five. */
function buildTasks(t: Translate, input: {
  today: string; queue?: ReminderQueue; claims: PaymentClaimOut[]; customers: CustomerOut[]; invoices: InvoiceOut[];
  money: boolean; followUps: boolean;
}): Task[] {
  const tasks: Task[] = [];
  if (input.money && input.queue) {
    const owed = new Map<string, { name: string; paise: number; count: number; days: number }>();
    for (const item of input.queue.items) {
      if (item.bucket !== "overdue") continue;
      const key = item.customer_id || item.customer_name;
      const row = owed.get(key) ?? { name: item.customer_name, paise: 0, count: 0, days: 0 };
      row.paise += item.balance_paise;
      row.count += 1;
      row.days = Math.max(row.days, item.days_overdue);
      owed.set(key, row);
    }
    const slowest = [...owed.values()].sort((a, b) => b.paise - a.paise);
    for (const [i, row] of slowest.slice(0, 3).entries()) {
      tasks.push({
        id: `owed-${i}`, tone: "red", icon: BellRing, to: "/app/finance?tab=reminders", action: t("Remind"),
        title: t("{name} owes {amount}", { name: row.name, amount: formatINR0(row.paise) }),
        detail: row.count === 1
          ? t("1 invoice, {days} late", { days: daysText(t, row.days) })
          : t("{n} invoices, the oldest {days} late", { n: row.count, days: daysText(t, row.days) }),
      });
    }
    const rest = slowest.slice(3);
    if (rest.length) {
      tasks.push({
        id: "owed-rest", tone: "red", icon: BellRing, to: "/app/finance?tab=reminders", action: t("View"),
        title: rest.length === 1 ? t("1 more customer is overdue") : t("{n} more customers are overdue", { n: rest.length }),
        detail: t("{amount} in total", { amount: formatINR0(rest.reduce((sum, r) => sum + r.paise, 0)) }),
      });
    }
  }
  const pending = input.claims.filter((c) => c.status === "pending");
  if (input.money && pending.length) {
    const amount = formatINR0(pending.reduce((sum, c) => sum + c.amount_paise, 0));
    tasks.push({
      id: "claims", tone: "brand", icon: BadgeCheck, to: "/app/finance?tab=confirm", action: t("Review"),
      title: pending.length === 1 ? t("{name} says they've paid", { name: pending[0].customer_name }) : t("{n} customers say they've paid", { n: pending.length }),
      detail: t("{amount} · check your bank, then confirm", { amount }),
    });
  }
  if (input.followUps) {
    const due = input.customers
      .filter((c) => c.next_follow_up && c.next_follow_up <= input.today && c.segment !== "inactive")
      .sort((a, b) => (a.next_follow_up ?? "").localeCompare(b.next_follow_up ?? ""));
    for (const c of due.slice(0, 3)) {
      const when = c.next_follow_up === input.today ? t("Due today") : t("Was due {date}", { date: formatDate(c.next_follow_up ?? "") });
      tasks.push({
        id: `follow-${c.id}`, tone: c.next_follow_up === input.today ? "sky" : "amber", icon: PhoneCall, to: `/app/customers?customer=${c.id}`, action: t("Open"),
        title: t("Follow up with {name}", { name: c.name }),
        detail: [when, c.contact_person, c.phone].filter(Boolean).join(" · "),
      });
    }
    if (due.length > 3) {
      const more = due.length - 3;
      tasks.push({
        id: "follow-rest", tone: "amber", icon: PhoneCall, to: "/app/customers", action: t("View"),
        title: more === 1 ? t("1 more follow-up is due") : t("{n} more follow-ups are due", { n: more }), detail: t("Set on your customers"),
      });
    }
  }
  if (input.money) {
    const drafts = input.invoices.filter((i) => i.status === "draft");
    if (drafts.length === 1) {
      tasks.push({
        id: "drafts", tone: "neutral", icon: FileText, to: "/app/finance", action: t("Open"),
        title: t("Draft for {name} isn't sent yet", { name: drafts[0].customer_name }),
        detail: `${formatINR(drafts[0].total_paise)} · ${drafts[0].number}`,
      });
    } else if (drafts.length > 1) {
      tasks.push({
        id: "drafts", tone: "neutral", icon: FileText, to: "/app/finance", action: t("Open"),
        title: t("{n} draft invoices aren't sent yet", { n: drafts.length }),
        detail: t("{amount} in total", { amount: formatINR0(drafts.reduce((sum, i) => sum + i.total_paise, 0)) }),
      });
    }
    const q = input.queue;
    if (q && q.due_soon_count > 0) {
      tasks.push({
        id: "due-soon", tone: "sky", icon: CalendarClock, to: "/app/finance?tab=reminders", action: t("View"),
        title: t("{amount} falls due in the next {days}", { amount: formatINR0(q.due_soon_paise), days: daysText(t, q.due_soon_window_days) }),
        detail: q.due_soon_count === 1 ? t("1 invoice") : t("{n} invoices", { n: q.due_soon_count }),
      });
    }
  }
  return tasks;
}

// ---- figures from the profit-and-loss report ----

interface MonthMoney { sales: number; expenses: number; profit: number; categories: { name: string; paise: number }[] }

/** Sales, expenses and profit (all before GST, as the report shows them) and spending by category. */
function readPnl(report: ReportOut | undefined): MonthMoney | null {
  if (!report) return null;
  const stat = (label: string, i: number) => {
    const s = report.summary.find((x) => x.label === label) ?? report.summary[i];
    return typeof s?.value === "number" ? s.value : 0;
  };
  const section = report.sections.find((s) => s.title === "Expenses by category");
  const categories = (section?.rows ?? [])
    .map((row) => ({ name: String(row[0] ?? ""), paise: typeof row[2] === "number" ? row[2] : 0 }))
    .filter((c) => c.paise > 0);
  return { sales: stat("Sales (before GST)", 0), expenses: stat("Expenses (before GST credit)", 1), profit: stat("Net profit", 2), categories };
}

/** The 1st of last month to the same day of the month as today (or last month's last day): a fair comparison
 *  for a month that isn't over yet. */
function sameDatesLastMonth(today: string): { start: string; end: string } {
  const [y, m, d] = today.split("-").map(Number);
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  const day = Math.min(d, new Date(Date.UTC(py, pm, 0)).getUTCDate());
  const pad = (n: number) => String(n).padStart(2, "0");
  return { start: `${py}-${pad(pm)}-01`, end: `${py}-${pad(pm)}-${pad(day)}` };
}

/** Per cent change, or null when there's nothing to compare with. */
function change(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

const arrow = (pct: number) => `${pct > 0 ? "↑" : pct < 0 ? "↓" : "→"} ${Math.abs(pct)}%`;

function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-neutral-200/60", className)} />;
}

/** The coral card at the top when money is overdue: the total, who owes it, what falls due soon, and one button to
 *  the reminders. */
function OverdueAlert({ queue, lang }: { queue: ReminderQueue; lang: Lang }) {
  const { t } = useT();
  if (queue.overdue_paise <= 0) return null;
  const amount = formatINR0(queue.overdue_paise);
  const owing = new Map<string, number>();
  for (const item of queue.items) if (item.bucket === "overdue") owing.set(item.customer_name, (owing.get(item.customer_name) ?? 0) + item.balance_paise);
  const names = [...owing.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  const shown = names.length > 3 ? [...names.slice(0, 2), t("{n} others", { n: names.length - 2 })] : names;
  const who = shown.length ? new Intl.ListFormat(LOCALE[lang], { type: "conjunction" }).format(shown) : "";
  const soon = queue.due_soon_paise > 0 ? t("{amount} more falls due in the next {days}.", { amount: formatINR0(queue.due_soon_paise), days: daysText(t, queue.due_soon_window_days) }) : "";
  return (
    <section className="panel alert-bad flex flex-wrap items-center gap-4 px-5 py-4" data-testid="home-overdue">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-bad-bg text-bad"><BellRing className="size-5" /></span>
      <div className="min-w-[14rem] flex-1">
        <p className="text-[17px] font-semibold text-neutral-900">
          {queue.overdue_count === 1 ? t("{amount} overdue on 1 invoice", { amount }) : t("{amount} overdue across {n} invoices", { amount, n: queue.overdue_count })}
        </p>
        <p className="mt-0.5 text-[15px] text-neutral-600">{[who && `${who}.`, soon].filter(Boolean).join(" ")}</p>
      </div>
      <Link to="/app/finance?tab=reminders" className={cn(buttonVariants({ variant: "outline" }), "gap-1.5 border-bad-line bg-transparent px-4 text-neutral-900 hover:border-bad hover:bg-bad-bg")} data-testid="home-overdue-action">
        {t("Payment reminders")} <ArrowRight className="size-4" />
      </Link>
    </section>
  );
}

/** A tiny line of the last months' sales, for the featured card. */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const max = Math.max(...values), min = Math.min(...values), w = 72, h = 28, span = max - min || 1;
  const pts = values.map((v, i) => [2 + (i * (w - 4)) / (values.length - 1), h - 4 - ((v - min) / span) * (h - 10)] as const);
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="hidden shrink-0 sm:block">
      <path d={pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")} fill="none" stroke="#C6FF35" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r={3} fill="#C6FF35" />
    </svg>
  );
}

function Kpi({ icon: Icon, label, value, pill, good, hint, featured, extra, to, testId }: {
  icon: LucideIcon; label: string; value: string; pill?: string | null; good?: boolean; hint?: string; featured?: boolean;
  extra?: ReactNode; to?: string; testId: string;
}) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-2.5">
        <span className="flex min-w-0 items-center gap-2.5 text-sm font-medium text-neutral-600">
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-[9px]", featured ? "bg-brand-100 text-brand-500" : "bg-white/[0.06] text-neutral-900")}><Icon className="size-[17px]" /></span>
          <span className="min-w-0 leading-snug [overflow-wrap:anywhere]">{label}</span>
        </span>
        {extra}
      </span>
      <span className="truncate font-display text-[1.6rem] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums text-neutral-900 sm:text-[2rem] xl:text-[2.25rem]" data-testid={`${testId}-value`}>{value}</span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-neutral-500">
        {pill && <span className={cn("rounded-full px-2 py-0.5 font-semibold tabular-nums", good ? "bg-brand-100 text-brand-500" : "bg-bad-bg text-bad")} data-testid={`${testId}-change`}>{pill}</span>}
        {hint && <span>{hint}</span>}
      </span>
    </>
  );
  const cls = cn("panel flex min-w-0 flex-col gap-3 p-4 sm:gap-3.5 sm:p-[22px]", featured && "glow-card", to && "panel-hover");
  return to
    ? <Link to={to} className={cls} data-testid={testId}>{body}</Link>
    : <div className={cls} data-testid={testId}>{body}</div>;
}

/** This month's four figures. Sales, expenses and profit come from the profit-and-loss report (before GST), compared
 *  with the same dates last month, so a month that's only half over isn't measured against a full one. */
function KpiRow({ now, before, range, months, activeCustomers, customersTo, loading }: {
  now: MonthMoney | null; before: MonthMoney | null; range: string; months: MonthPoint[]; activeCustomers: number | null;
  customersTo?: string; loading: boolean;
}) {
  const { t } = useT();
  if (loading) {
    return <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="panel p-5"><Skeleton className="h-8 w-32" /><Skeleton className="mt-4 h-9 w-36" /><Skeleton className="mt-4 h-4 w-28" /></div>)}</div>;
  }
  const vs = range ? t("vs {range}", { range }) : "";
  const pct = (cur?: number, prev?: number) => (cur === undefined || prev === undefined ? null : change(cur, prev));
  const sales = pct(now?.sales, before?.sales), spend = pct(now?.expenses, before?.expenses), profit = pct(now?.profit, before?.profit);
  const current = months[months.length - 1];
  const fresh = current?.new_customers ?? 0;
  return (
    <section aria-label={t("Money at a glance")} className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" data-testid="home-kpis">
      <Kpi
        featured icon={TrendingUp} label={t("Sales this month")} value={formatINR0(now?.sales ?? 0)} testId="home-kpi-sales" to="/app/reports"
        pill={sales === null ? null : arrow(sales)} good={(sales ?? 0) >= 0} hint={[t("before GST"), sales === null ? "" : vs].filter(Boolean).join(" · ")}
        extra={<Sparkline values={months.map((m) => m.billed_paise)} />}
      />
      <Kpi
        icon={Receipt} label={t("Expenses")} value={formatINR0(now?.expenses ?? 0)} testId="home-kpi-expenses" to="/app/finance?tab=expenses"
        pill={spend === null ? null : arrow(spend)} good={(spend ?? 0) <= 0} hint={spend === null ? t("this month so far") : vs}
      />
      <Kpi
        icon={IndianRupee} label={t("Profit")} value={formatINR0(now?.profit ?? 0)} testId="home-kpi-profit" to="/app/reports"
        pill={profit === null ? null : arrow(profit)} good={(profit ?? 0) >= 0} hint={profit === null ? t("sales minus expenses") : vs}
      />
      <Kpi
        icon={Users} label={t("Active customers")} value={String(activeCustomers ?? 0)} testId="home-kpi-customers" to={customersTo}
        pill={fresh > 0 ? `+${fresh}` : null} good hint={fresh > 0 ? t("new this month") : t("none new this month")}
      />
    </section>
  );
}

/** An element's size, kept up to date, so a chart can draw in real pixels (its text never shrinks on a phone) and fill
 *  the height its card has beside the AI card. */
function useSize<T extends HTMLElement>(): [React.RefObject<T | null>, number, number] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setSize({ width: el.clientWidth, height: el.clientHeight });
    const observer = new ResizeObserver(([entry]) => setSize({ width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size.width, size.height];
}

/** A round top for the chart's scale (1, 2, 2.5 or 5 × a power of ten). */
function niceCeil(value: number): number {
  if (value <= 0) return 100_000;
  const exp = Math.pow(10, Math.floor(Math.log10(value)));
  const f = value / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
}

/** Axis amounts the Indian way, short: ₹50K, ₹1L, ₹1.5L, ₹2Cr. */
function axisINR(paise: number): string {
  const r = paise / 100;
  const short = (n: number) => String(Number(n.toFixed(1)));
  if (r >= 1e7) return `₹${short(r / 1e7)}Cr`;
  if (r >= 1e5) return `₹${short(r / 1e5)}L`;
  if (r >= 1e3) return `₹${short(r / 1e3)}K`;
  return `₹${Math.round(r)}`;
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** How wide a chart label is in px at 13px (the axis text), in the app's fonts. */
function textWidth(text: string): number {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return text.length * 9;
  measureCtx.font = `13px ${getComputedStyle(document.documentElement).getPropertyValue("--font-sans") || "sans-serif"}`;
  return measureCtx.measureText(text).width;
}

/** Invoices billed each month (with GST), as one lime line. Hover or tap a month for its figure; "See as a table"
 *  shows every number. */
function SalesChart({ summary6, summary12, canYear, lang }: {
  summary6: { data?: { months: MonthPoint[] }; isPending: boolean }; summary12: { data?: { months: MonthPoint[] } };
  canYear: boolean; lang: Lang;
}) {
  const { t } = useT();
  const [range, setRange] = useState<6 | 12>(6);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const [box, width, height] = useSize<HTMLDivElement>();
  const months = (range === 12 ? summary12.data?.months : undefined) ?? summary6.data?.months ?? [];
  const values = months.map((m) => m.billed_paise);
  const empty = !summary6.isPending && values.every((v) => v === 0);

  // As wide as the card, and as tall as the room beside the AI card (220–380 px).
  const W = Math.max(width, 280), H = Math.min(Math.max(height, 220), 380);
  const L = 52, R = 18, T = 26, B = 32;
  const max = niceCeil(Math.max(...values, 0) * 1.08);
  const step = months.length > 1 ? (W - L - R) / (months.length - 1) : 0;
  const x = (i: number) => L + i * step;
  const y = (v: number) => H - B - (v / max) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const last = values.length - 1;
  // Month names are measured in the language on screen (Tamil's are much wider than "Jun"); when neighbours would
  // touch, every other month is named.
  const widest = Math.max(0, ...months.map((m) => textWidth(monthName(m.month, lang, "short"))));
  const everyOther = step < widest + 12;
  // The latest month's figure sits above its point, unless the line comes down into it from the month before;
  // then below, so the label never sits on the line.
  const fromAbove = last > 0 && values[last - 1] > values[last];
  const labelY = fromAbove && y(values[last]) + 28 <= H - B - 4 ? y(values[last]) + 28 : y(values[last]) - 16;

  return (
    <article className="panel flex min-w-0 flex-[3_1_560px] flex-col gap-4 p-5 sm:p-6" data-testid="home-sales-chart">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[21px] text-neutral-900">{t("Sales")}</h2>
          <p className="mt-0.5 text-sm text-neutral-500">{t("Invoices billed each month, with GST")}</p>
        </div>
        {canYear && (
          <div role="group" aria-label={t("Time range")} className="flex rounded-[11px] border border-neutral-200 bg-sunken p-[3px]">
            {([6, 12] as const).map((r) => (
              <button
                key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)} data-testid={`home-chart-range-${r}`}
                className={cn("h-9 rounded-lg px-3.5 text-[13px] font-semibold transition-colors duration-200", range === r ? "bg-brand-100 text-brand-500" : "text-neutral-600 hover:text-neutral-900")}
              >
                {r === 6 ? t("6 months") : t("12 months")}
              </button>
            ))}
          </div>
        )}
      </div>
      <div ref={box} className="relative min-h-[220px] flex-1">
        {summary6.isPending ? <Skeleton className="h-[220px] w-full" /> : empty ? (
          <div className="grid h-[220px] place-items-center rounded-xl border border-dashed border-neutral-300 px-6 text-center" data-testid="home-sales-empty">
            <p className="max-w-sm text-[15px] text-neutral-600">{t("Your sales line starts with your first invoice.")}</p>
          </div>
        ) : width > 0 && (
          <>
            <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("Sales by month: {list}", { list: months.map((m, i) => `${monthName(m.month, lang, "long")} ${formatINR0(values[i])}`).join(", ") })} className="absolute inset-x-0 top-0 block" onMouseLeave={() => setHover(null)}>
              <defs>
                <linearGradient id="home-sales-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#C6FF35" stopOpacity={0.26} />
                  <stop offset="1" stopColor="#C6FF35" stopOpacity={0} />
                </linearGradient>
              </defs>
              {ticks.map((v, i) => (
                <g key={i}>
                  <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={i === 0 ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.06)"} />
                  <text x={L - 10} y={y(v) + 4} textAnchor="end" className="fill-neutral-500 font-mono text-[13px]">{axisINR(v)}</text>
                </g>
              ))}
              {months.length > 1 && <path d={`${line} L${x(last).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z`} fill="url(#home-sales-fill)" />}
              <path d={line} fill="none" stroke="#C6FF35" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
              {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T - 6} y2={y(0)} stroke="rgba(255,255,255,0.14)" />}
              {values.map((v, i) => i === last ? (
                <g key={i}>
                  <circle cx={x(i)} cy={y(v)} r={13} fill="#C6FF35" fillOpacity={0.16} />
                  <circle cx={x(i)} cy={y(v)} r={5.5} fill="#C6FF35" stroke="#0C110D" strokeWidth={2} />
                </g>
              ) : (
                <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 5 : 4} fill="#0C110D" stroke="#C6FF35" strokeWidth={2} />
              ))}
              {hover === null && <text x={Math.min(x(last), W - 4)} y={labelY} textAnchor="end" className="fill-neutral-900 text-[14px] font-semibold">{formatINR0(values[last])}</text>}
              {months.map((m, i) => (everyOther && i % 2 !== last % 2) ? null : (
                <text key={m.month} x={x(i)} y={H - 8} textAnchor={i === last ? "end" : i === 0 ? "start" : "middle"} className={cn("text-[13px]", i === last ? "fill-neutral-900" : "fill-neutral-500")}>{monthName(m.month, lang, "short")}</text>
              ))}
              {months.map((m, i) => (
                <rect key={`hit-${m.month}`} x={x(i) - Math.max(step, 24) / 2} y={0} width={Math.max(step, 24)} height={H - B + 8} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
              ))}
            </svg>
            {hover !== null && (
              <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-[10px] border border-neutral-300 bg-sunken px-3 py-2 text-[13px] shadow-xl" style={{ left: Math.min(Math.max(x(hover), 70), W - 70), top: y(values[hover]) - 12 }} data-testid="home-chart-tooltip">
                <p className="font-medium text-neutral-800">{monthName(months[hover].month, lang, "long")}{months[hover].partial ? ` · ${t("so far")}` : ""}</p>
                <p className="tabular-nums font-semibold text-neutral-900">{formatINR0(values[hover])}</p>
              </div>
            )}
          </>
        )}
      </div>
      {table && !empty && (
        <div className="overflow-x-auto rounded-xl border border-neutral-200" data-testid="home-sales-table">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-neutral-500"><th scope="col" className="px-3 py-2 font-semibold">{t("Month")}</th><th scope="col" className="px-3 py-2 text-right font-semibold">{t("Billed")}</th><th scope="col" className="px-3 py-2 text-right font-semibold">{t("Received")}</th></tr></thead>
            <tbody>{months.map((m) => <tr key={m.month} className="border-t border-neutral-200"><td className="px-3 py-2 text-neutral-700">{monthName(m.month, lang, "long")}</td><td className="px-3 py-2 text-right tabular-nums text-neutral-900">{formatINR0(m.billed_paise)}</td><td className="px-3 py-2 text-right tabular-nums text-neutral-700">{formatINR0(m.collected_paise)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        {!empty && <button type="button" onClick={() => setTable((v) => !v)} aria-expanded={table} className="font-semibold text-brand-500 transition-colors hover:text-brand-700" data-testid="home-sales-table-toggle">{table ? t("Hide the table") : t("See as a table")}</button>}
        <Link to="/app/reports" className="ml-auto inline-flex items-center gap-1.5 font-semibold text-brand-500 transition-colors hover:text-brand-700" data-testid="home-reports">{t("Charts and full reports")} <ArrowRight className="size-4" /></Link>
      </div>
    </article>
  );
}

interface Fact { label: string; text: string }

/** The AI Business Manager's card: plain facts worked out from the figures above (by the app, not the AI), and a
 *  box that sends a question to the real assistant. */
function BusinessManagerCard({ facts, money }: { facts: Fact[]; money: boolean }) {
  const { t } = useT();
  const navigate = useNavigate();
  const [question, setQuestion] = useState("");
  const ask = (q: string) => navigate(`/app/assistant?agent=business&prompt=${encodeURIComponent(q)}&send=1`);
  const submit = (e: FormEvent) => { e.preventDefault(); if (question.trim()) ask(question.trim()); };
  const chips = money ? [t("Who owes me money right now?"), t("What should I focus on this week?")] : [t("What needs my attention today?"), t("What should I focus on this week?")];
  return (
    <article aria-labelledby="home-ai-title" className="panel ai-panel flex min-w-0 flex-[2_1_340px] flex-col gap-[18px] p-5 sm:p-6" data-testid="home-ai">
      <div className="flex items-center gap-3.5">
        <span className="ai-orb grid size-[46px] shrink-0 place-items-center rounded-full" aria-hidden="true"><Sparkles className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h2 id="home-ai-title" className="text-[19px] text-neutral-900">{t("Business Manager")}</h2>
          <p className="text-[13px] text-neutral-500">{t("Your AI assistant")}</p>
        </div>
      </div>
      {facts.length > 0 ? (
        <ul className="flex flex-col gap-3.5" data-testid="home-ai-facts">
          {facts.map((f, i) => (
            <li key={f.label} className={cn("flex flex-col gap-1", i < facts.length - 1 && "border-b border-neutral-200 pb-3.5")}>
              <span className="font-mono text-xs uppercase tracking-[0.1em] text-brand-500">{f.label}</span>
              <span className="text-base leading-snug text-neutral-900">{f.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-base text-neutral-700">{t("Ask about your sales, dues or spending.")}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {chips.map((q) => (
          <button key={q} type="button" onClick={() => ask(q)} className="min-h-[38px] rounded-full border border-neutral-300 px-3.5 text-left text-sm text-neutral-600 transition-colors duration-200 hover:border-brand-300 hover:text-neutral-900" data-testid="home-ai-chip">{q}</button>
        ))}
      </div>
      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="home-ask-input" className="sr-only">{t("Ask the AI assistant")}</label>
        <input
          id="home-ask-input" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={2000}
          placeholder={t("Ask about your business…")} data-testid="home-ask-input"
          className="h-12 min-w-0 flex-1 rounded-xl border border-brand-200 bg-sunken px-4 text-[15px] text-neutral-900 outline-none transition-[border-color,box-shadow] duration-200 placeholder:text-neutral-500 focus:border-brand-500 focus:shadow-[0_0_0_3px_rgb(198_255_53/0.14)]"
        />
        <button type="submit" aria-label={t("Send question")} disabled={!question.trim()} className="grid size-12 shrink-0 place-items-center rounded-xl bg-brand-500 text-on-fill transition-colors duration-200 hover:bg-brand-700 disabled:opacity-60" data-testid="home-ask">
          <ArrowRight className="size-5" />
        </button>
      </form>
      {facts.length > 0 && <p className="text-[13px] text-neutral-500">{t("These come straight from your records. Ask the Business Manager to explain them.")}</p>}
    </article>
  );
}

const TODAY_SHOWN = 4;

function TodayList({ tasks, loading }: { tasks: Task[]; loading: boolean }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const shown = all ? tasks : tasks.slice(0, TODAY_SHOWN);
  return (
    <article className="panel flex min-w-0 flex-col p-0" data-testid="home-today">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-5 pb-2 pt-5 sm:px-[22px]">
        <h2 className="text-[19px] text-neutral-900">{t("To do today")}</h2>
        {!loading && tasks.length > 0 && <span className="text-sm text-neutral-500" data-testid="home-today-count">{tasks.length === 1 ? t("1 thing needs you") : t("{n} things need you", { n: tasks.length })}</span>}
      </div>
      {loading ? (
        <div className="flex flex-col gap-4 p-5">{[0, 1, 2].map((i) => <div key={i} className="flex items-center gap-3"><Skeleton className="size-9 rounded-[10px]" /><div className="flex-1"><Skeleton className="h-4 w-1/2" /><Skeleton className="mt-2 h-3.5 w-1/3" /></div></div>)}</div>
      ) : tasks.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 px-5 py-8 text-center" data-testid="home-today-empty">
          <span className="grid size-11 place-items-center rounded-xl bg-ok-bg text-ok"><CheckCircle2 className="size-5" /></span>
          <p className="mt-1.5 text-base font-semibold text-neutral-900">{t("You're all caught up")}</p>
          <p className="max-w-sm text-sm text-neutral-500">{t("Overdue payments, follow-ups and unsent drafts will show up here when they need you.")}</p>
        </div>
      ) : (
        <ul className="flex flex-col px-2.5 pb-2.5">
          {shown.map((task) => (
            <li key={task.id} data-testid={`home-task-${task.id}`}>
              {/* The whole row is the link: a big target on a phone. */}
              <Link to={task.to} aria-label={`${task.title}. ${task.detail}. ${task.action}`} className="group flex items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors duration-200 hover:bg-white/[0.035] focus-visible:bg-white/[0.035]">
                <span className={cn("grid size-9 shrink-0 place-items-center rounded-[10px]", TONE[task.tone])}><task.icon className="size-[18px]" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium leading-snug text-neutral-900">{task.title}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-neutral-500">{task.detail}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-neutral-500 transition-colors group-hover:text-neutral-900" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!loading && tasks.length > TODAY_SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-auto flex w-full items-center justify-center gap-1.5 border-t border-neutral-200 px-5 py-3.5 text-sm font-semibold text-brand-500 transition-colors hover:bg-white/[0.03] hover:text-brand-700" data-testid="home-today-toggle" aria-expanded={all}>
          {all ? t("Show fewer") : t("Show all {n}", { n: tasks.length })}
          <ChevronDown className={cn("size-4 transition-transform", all && "rotate-180")} aria-hidden="true" />
        </button>
      )}
    </article>
  );
}

type ActivityTone = "ok" | "warn" | "info" | "brand";
const DOT: Record<ActivityTone, string> = {
  ok: "bg-ok shadow-[0_0_0_4px_rgb(95_217_154/0.14)]",
  warn: "bg-warn shadow-[0_0_0_4px_rgb(242_185_80/0.14)]",
  info: "bg-info shadow-[0_0_0_4px_rgb(141_194_247/0.14)]",
  brand: "bg-brand-500 shadow-[0_0_0_4px_rgb(198_255_53/0.14)]",
};
const REMINDED: Record<ReminderChannel, string> = {
  whatsapp: msg("Reminded {name} on WhatsApp"), email: msg("Reminded {name} by email"), phone: msg("Reminded {name} by phone"),
  sms: msg("Reminded {name} by SMS"), other: msg("Reminded {name}"),
};

interface Activity { id: string; at: string; tone: ActivityTone; title: string; detail: string }

/** The latest payments, reminders, invoices and new customers, from what Home has already loaded. */
function buildActivity(t: Translate, invoices: InvoiceOut[], customers: CustomerOut[]): Activity[] {
  const items: Activity[] = [];
  for (const inv of invoices) {
    if (inv.status === "draft") continue;
    items.push({ id: `inv-${inv.id}`, at: inv.created_at, tone: "brand", title: t("Invoice {number} for {name}", { number: inv.number, name: inv.customer_name }), detail: formatINR0(inv.total_paise) });
    for (const p of inv.payments) {
      const whole = p.amount_paise >= inv.total_paise;
      items.push({
        id: `pay-${p.id}`, at: p.received_on, tone: whole ? "ok" : "warn",
        title: whole ? t("{name} paid {amount}", { name: inv.customer_name, amount: formatINR0(p.amount_paise) }) : t("{name} paid {amount} of {total}", { name: inv.customer_name, amount: formatINR0(p.amount_paise), total: formatINR0(inv.total_paise) }),
        detail: inv.number,
      });
    }
    for (const r of inv.reminders) {
      items.push({ id: `rem-${r.id}`, at: r.at || r.sent_on, tone: "info", title: t(REMINDED[r.channel] ?? REMINDED.other, { name: inv.customer_name }), detail: formatINR0(inv.total_paise - inv.paid_paise) });
    }
  }
  for (const c of customers) {
    if (c.id === WALK_IN_ID) continue;
    items.push({ id: `cus-${c.id}`, at: c.created_at, tone: "brand", title: t("New customer: {name}", { name: c.name }), detail: "" });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
}

function RecentActivity({ items, today, lang }: { items: Activity[]; today: string; lang: Lang }) {
  const { t } = useT();
  const yesterday = new Date(utcDay(today).getTime() - 86_400_000).toISOString().slice(0, 10);
  const time = new Intl.DateTimeFormat(LOCALE[lang], { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const when = (at: string) => {
    const day = at.length > 10 ? new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : at.slice(0, 10);
    if (day === today) return at.length > 10 ? time.format(new Date(at)) : t("Today");
    if (day === yesterday) return t("Yesterday");
    return formatDate(day);
  };
  return (
    <article className="panel flex min-w-0 flex-col gap-4 p-5 sm:p-[22px]" data-testid="home-activity">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[19px] text-neutral-900">{t("Recent activity")}</h2>
        <Link to="/app/finance" className="text-sm font-semibold text-brand-500 transition-colors hover:text-brand-700">{t("See all")}</Link>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-neutral-500" data-testid="home-activity-empty">{t("Payments, reminders and new invoices will show up here.")}</p>
      ) : (
        <ol className="flex flex-col">
          {items.map((a, i) => (
            <li key={a.id} className="flex gap-3.5" data-testid="home-activity-item">
              <span aria-hidden="true" className="flex flex-col items-center pt-1.5">
                <span className={cn("size-2.5 shrink-0 rounded-full", DOT[a.tone])} />
                {i < items.length - 1 && <span className="mt-2 w-px flex-1 bg-neutral-200" />}
              </span>
              <span className={cn("flex min-w-0 flex-1 flex-col", i < items.length - 1 && "pb-4")}>
                <span className="text-[15px] leading-snug text-neutral-900">{a.title}</span>
                <span className="text-[13px] text-neutral-500">{[a.detail, when(a.at)].filter(Boolean).join(" · ")}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

/** This month's spending by category (before GST credit, as in the profit-and-loss report), as bars of one colour. */
function MoneyGoes({ money, month, className }: { money: MonthMoney | null; month: string; className?: string }) {
  const { t } = useT();
  // Up to six categories as they are; with more, the smallest go into one "Other" row (the business's own "Other"
  // category, when it has one, so the screen never shows "Other" twice).
  const cats = money?.categories ?? [];
  let rows = cats;
  if (cats.length > 6) {
    const top = cats.slice(0, 5).map((c) => ({ ...c }));
    const restPaise = cats.slice(5).reduce((sum, c) => sum + c.paise, 0);
    const other = top.find((c) => c.name === "Other");
    if (other) {
      other.paise += restPaise;
      rows = top.sort((a, b) => b.paise - a.paise);
    } else {
      rows = [...top, { name: t("Other"), paise: restPaise }];
    }
  }
  const max = Math.max(...rows.map((r) => r.paise), 1);
  return (
    <article className={cn("panel flex min-w-0 flex-col gap-4 p-5 sm:p-[22px]", className)} data-testid="home-money-goes">
      <div>
        <h2 className="text-[19px] text-neutral-900">{t("Where the money goes")}</h2>
        <p className="mt-0.5 text-sm text-neutral-500">{t("{month} so far · {amount}", { month, amount: formatINR0(money?.expenses ?? 0) })}</p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500" data-testid="home-money-goes-empty">{t("No expenses this month yet.")}</p>
      ) : (
        <ul className="flex flex-col gap-3.5">
          {rows.map((r) => (
            <li key={r.name} className="flex flex-col gap-1.5">
              <span className="flex justify-between gap-2 text-sm"><span className="min-w-0 truncate text-neutral-600">{r.name}</span><span className="font-semibold tabular-nums text-neutral-900">{formatINR0(r.paise)}</span></span>
              <span className="h-2 overflow-hidden rounded-full bg-white/[0.05]" aria-hidden="true"><span className="block h-full rounded-full bg-brand-700" style={{ width: `${Math.max((r.paise / max) * 100, 2)}%` }} /></span>
            </li>
          ))}
        </ul>
      )}
      <Link to="/app/finance?tab=expenses" className="mt-auto inline-flex items-center gap-1.5 text-sm font-semibold text-brand-500 transition-colors hover:text-brand-700">{rows.length ? t("All expenses") : t("Add expense")} <ArrowRight className="size-4" /></Link>
    </article>
  );
}

/** The setup guide for owners and admins (others join a business that's already set up). `ready` is false until
 *  everything it depends on has loaded, so Home doesn't flash the everyday layout before the first-day one. */
function useSetupSteps(me: MeOut, counts: { customers: number; invoices: number } | null): { ready: boolean; steps: SetupStep[] | null } {
  const { t } = useT();
  const role = me.user.role;
  const manages = role === "owner" || role === "admin";
  const settings = usePaymentSettings(manages);
  const resend = useMutation({
    mutationFn: () => apiPost<MessageOut>("/auth/resend-verification"),
    onSuccess: (d) => toast.success(t(d.message)),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!counts) return { ready: false, steps: null };
  if (!manages) return { ready: true, steps: null };
  if (settings.isPending) return { ready: false, steps: null };
  const org = me.organization;
  const steps: SetupStep[] = [];
  if (!me.user.email_verified) {
    steps.push({
      id: "verify", done: false, title: t("Verify your email"), action: t("Resend email"), onAction: () => resend.mutate(), busy: resend.isPending,
      detail: t("Open the link we sent to {email}. Then you can invite your team.", { email: me.user.email }),
    });
  }
  steps.push({
    id: "profile", done: !!(org.state_code && org.address), to: "/app/settings", action: t("Add address"), title: t("Add your business address"),
    detail: t("It goes on every invoice, and your state decides CGST + SGST or IGST."),
  });
  if (settings.data) {
    steps.push({
      id: "payments", done: !!(settings.data.upi_id || settings.data.show_bank), to: "/app/settings?tab=payments", action: t("Add UPI ID"), title: t("Choose how customers pay you"),
      detail: t("Add your UPI ID or bank details. Every invoice then carries a link your customer can pay from."),
    });
  }
  steps.push({
    id: "customer", done: counts.customers > 0, to: "/app/customers?new=customer", action: t("Add customer"), title: t("Add your first customer"),
    detail: t("Who you bill, with their phone and email for reminders."),
  });
  steps.push({
    id: "invoice", done: counts.invoices > 0, to: "/app/finance?new=invoice", action: t("Create invoice"), title: t("Send your first invoice"),
    detail: t("GST is worked out for you, and your customer gets a link to pay."),
  });
  return { ready: true, steps };
}

function StepAction({ step, primary }: { step: SetupStep; primary: boolean }) {
  const cls = cn(buttonVariants({ variant: primary ? "default" : "outline" }), "px-5");
  if (step.onAction) {
    return <button type="button" onClick={step.onAction} disabled={step.busy} className={cls} data-testid={`setup-step-${step.id}-action`}>{step.action}</button>;
  }
  return <Link to={step.to ?? "/app/settings"} className={cls} data-testid={`setup-step-${step.id}-action`}>{step.action}</Link>;
}

function SetupProgress({ done, total }: { done: number; total: number }) {
  return (
    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.07]" aria-hidden="true">
      <div className="h-full rounded-full bg-brand-500 shadow-[0_0_12px_rgb(198_255_53/0.5)] transition-[width] duration-500" style={{ width: `${(done / Math.max(total, 1)) * 100}%` }} />
    </div>
  );
}

/** First day: every step, the next one open with its button. */
function SetupGuide({ steps }: { steps: SetupStep[] }) {
  const { t } = useT();
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  return (
    <section className="panel overflow-hidden p-0" data-testid="home-setup">
      <div className="px-5 pb-4 pt-5 sm:px-6">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xl text-neutral-900">{t("Get your business ready")}</h2>
          <span className="text-sm text-neutral-500" data-testid="home-setup-progress">{t("{done} of {total} done", { done, total: steps.length })}</span>
        </div>
        <SetupProgress done={done} total={steps.length} />
      </div>
      <ol className="border-t border-neutral-200">
        {steps.map((step, i) => {
          const isNext = step === next;
          return (
            <li key={step.id} className={cn("flex gap-4 border-b border-neutral-200 px-5 py-5 last:border-b-0 sm:px-6", isNext && "bg-brand-50")} data-testid={`setup-step-${step.id}`} data-done={step.done}>
              {step.done
                ? <CheckCircle2 className="mt-0.5 size-7 shrink-0 text-ok" aria-label={t("Done")} />
                : <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold", isNext ? "bg-brand-600 text-on-fill" : "border-[1.5px] border-neutral-300 text-neutral-500")}>{i + 1}</span>}
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-3">
                <div className="min-w-[12rem] flex-1">
                  <p className={cn("text-base font-semibold", step.done ? "text-neutral-500 line-through decoration-neutral-300" : "text-neutral-900")}>{step.title}</p>
                  {!step.done && <p className="mt-0.5 text-sm leading-relaxed text-neutral-600">{step.detail}</p>}
                </div>
                {!step.done && <StepAction step={step} primary={isNext} />}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** After the first day, while steps remain: progress, and the next step as one button-like row. */
function GettingStarted({ steps }: { steps: SetupStep[] }) {
  const { t } = useT();
  const next = steps.find((s) => !s.done);
  if (!next) return null;
  const done = steps.filter((s) => s.done).length;
  const inner = (
    <>
      <Circle className="size-[18px] shrink-0 text-brand-500" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-left text-[15px] font-semibold text-neutral-900">{next.title}</span>
      <ArrowRight className="size-4 shrink-0 text-brand-500" aria-hidden="true" />
    </>
  );
  const cls = "flex min-h-12 w-full items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 transition-colors duration-200 hover:border-brand-500";
  return (
    <section className="panel flex flex-wrap items-center gap-x-6 gap-y-4 p-5" data-testid="home-setup-compact">
      <div className="min-w-[14rem] flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg text-neutral-900">{t("Finish setting up")}</h2>
          <span className="text-sm text-neutral-500" data-testid="home-setup-progress">{t("{done} of {total} done", { done, total: steps.length })}</span>
        </div>
        <SetupProgress done={done} total={steps.length} />
      </div>
      <div className="w-full sm:w-auto sm:min-w-[20rem]" data-testid={`setup-step-${next.id}`}>
        {next.onAction
          ? <button type="button" onClick={next.onAction} disabled={next.busy} aria-label={`${next.title}: ${next.action}`} className={cls} data-testid={`setup-step-${next.id}-action`}>{inner}</button>
          : <Link to={next.to ?? "/app/settings"} aria-label={`${next.title}: ${next.action}`} className={cls} data-testid={`setup-step-${next.id}-action`}>{inner}</Link>}
      </div>
    </section>
  );
}

export default function Overview() {
  const me = useMe().data;
  if (!me) return null;
  return <Home me={me} />;
}

function Home({ me }: { me: MeOut }) {
  const { t, tx } = useT();
  const lang = useLang();
  const role = me.user.role;
  const money = role !== "staff";               // staff never see amounts
  const customersAccess = role !== "accountant";  // accountants can't open Customers
  const canInvoice = role !== "staff";
  const customersQuery = useCustomers();
  const invoicesQuery = useInvoices();
  const queueQuery = useReminderQueue();
  const claimsQuery = usePaymentClaims(money);
  const customers = customersQuery.data ?? [];
  const invoices = invoicesQuery.data ?? [];

  // This month and the same dates last month, from the profit-and-loss report; the chart and customers from analytics.
  const previous = sameDatesLastMonth(me.today);
  const pnlNow = useReport("pnl", { period: "this_month" });
  const pnlBefore = useReport("pnl", { period: "custom", ...previous });
  const now = readPnl(pnlNow.data), before = readPnl(pnlBefore.data);
  const canYear = usePlanFeatures().has("analytics") === true;
  const summary6 = useAnalyticsSummary(6);
  const summary12 = useAnalyticsSummary(12, canYear);
  const months = summary6.data?.months ?? [];

  // Settled = loaded or failed; a failed load never counts as "no customers yet", so it can't trigger the first-day view.
  const loaded = customersQuery.isSuccess && (!money || invoicesQuery.isSuccess);
  const settled = !customersQuery.isPending && (!money || !invoicesQuery.isPending);
  const setup = useSetupSteps(me, settled ? { customers: customers.length, invoices: invoices.length } : null);
  const steps = setup.steps;
  const firstDay = loaded && !!steps && customers.length === 0 && invoices.length === 0;
  const setupLeft = !!steps && steps.some((s) => !s.done);

  const tasksLoading = customersQuery.isPending || (money && (invoicesQuery.isPending || queueQuery.isPending));
  const tasks = buildTasks(t, {
    today: me.today, queue: queueQuery.data, claims: claimsQuery.data ?? [], customers, invoices, money, followUps: customersAccess,
  });

  const name = me.user.name.split(" ")[0];
  const weekday = new Intl.DateTimeFormat(LOCALE[lang], { weekday: "long", timeZone: "UTC" }).format(utcDay(me.today));
  const eyebrow = [t("Home"), `${weekday} ${formatDate(me.today)}`, me.organization.fy_label].filter(Boolean).join(" · ");
  const thisMonth = monthName(me.today.slice(0, 7), lang, "long");
  const range = new Intl.DateTimeFormat(LOCALE[lang], { day: "numeric", month: "short", timeZone: "UTC" }).formatRange(utcDay(previous.start), utcDay(previous.end));

  // Plain facts for the Business Manager's card, worked out from the figures on this screen.
  const facts: Fact[] = [];
  if (money && now && before && (now.sales > 0 || before.sales > 0)) {
    const diff = now.sales - before.sales;
    const [y, m, d] = me.today.split("-").map(Number);
    const left = new Date(Date.UTC(y, m, 0)).getUTCDate() - d;
    const toGo = left > 0 ? ` ${t("{days} to go this month.", { days: daysText(t, left) })}` : "";
    facts.push({
      label: t("Sales"),
      text: (diff > 0 ? t("Sales are {amount} ahead of the same dates last month.", { amount: formatINR0(diff) })
        : diff < 0 ? t("Sales are {amount} behind the same dates last month.", { amount: formatINR0(-diff) })
        : t("Sales match the same dates last month so far.")) + toGo,
    });
  }
  const top = money ? [...(queueQuery.data?.items ?? [])].filter((i) => i.bucket === "overdue").sort((a, b) => b.balance_paise - a.balance_paise)[0] : undefined;
  if (top) facts.push({ label: t("Collections"), text: t("{amount} from {name} is {days} late.", { name: top.customer_name, amount: formatINR0(top.balance_paise), days: daysText(t, top.days_overdue) }) });
  else if (money && queueQuery.data) facts.push({ label: t("Collections"), text: t("Nothing is overdue right now.") });
  const biggest = now?.categories[0];
  if (money && biggest && now && now.expenses > 0) facts.push({ label: t("Spending"), text: t("{category} is {pct}% of this month's expenses.", { category: biggest.name, pct: Math.round((biggest.paise / now.expenses) * 100) }) });

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 sm:gap-6">
      <header className="flex flex-col gap-5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow mb-2.5" data-testid="home-date">{eyebrow}</p>
          <h1 data-testid="page-title" className="text-[2rem] leading-[1.08] text-neutral-900 sm:text-[2.875rem]">{t(greetingKey(), { name })}</h1>
          <p className="mt-2.5 text-base text-neutral-600 sm:text-lg" data-testid="home-summary">
            {firstDay ? t("Let's get your business ready. It takes about five minutes.") : tx("Here's where {name} stands today.", { name: <span className="font-medium text-neutral-900">{me.organization.name}</span> })}
          </p>
        </div>
        {/* On the first day the setup steps already lead to these two, so they'd only repeat. */}
        {!firstDay && (canInvoice || customersAccess) && (
          <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
            {customersAccess && (
              <Link to="/app/customers?new=customer" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "px-5")} data-testid="home-add-customer">
                <UserPlus className="size-[18px]" /> {t("Add customer")}
              </Link>
            )}
            {canInvoice && (
              <Link to="/app/finance?new=invoice" className={cn(buttonVariants({ size: "lg" }), "px-6")} data-testid="home-new-invoice">
                <Plus className="size-[18px]" /> {t("New invoice")}
              </Link>
            )}
          </div>
        )}
      </header>

      {!setup.ready ? (
        <div className="flex flex-col gap-5" data-testid="home-loading" aria-busy="true">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : firstDay && steps ? (
        <div className="w-full max-w-3xl"><SetupGuide steps={steps} /></div>
      ) : (
        <>
          {setupLeft && steps && <GettingStarted steps={steps} />}
          {money && queueQuery.data && <OverdueAlert queue={queueQuery.data} lang={lang} />}
          {money && (
            <KpiRow
              now={now} before={before} range={range} months={months} activeCustomers={summary6.data?.kpis.active_customers ?? null}
              customersTo={customersAccess ? "/app/customers" : undefined} loading={pnlNow.isPending || summary6.isPending}
            />
          )}
          <div className="flex flex-wrap gap-4">
            {money && <SalesChart summary6={summary6} summary12={summary12} canYear={canYear} lang={lang} />}
            <BusinessManagerCard facts={facts} money={money} />
          </div>
          <div className={cn("grid items-stretch gap-4", money ? "md:grid-cols-2 xl:grid-cols-3" : "md:grid-cols-2")}>
            <TodayList tasks={tasks} loading={tasksLoading} />
            {money && <RecentActivity items={buildActivity(t, invoices, customers)} today={me.today} lang={lang} />}
            {money && <MoneyGoes money={now} month={thisMonth} className="md:col-span-2 xl:col-span-1" />}
          </div>
        </>
      )}
      {setup.ready && !money && (
        <p className="flex items-center gap-2 text-sm text-neutral-500" data-testid="home-staff-note"><Wallet className="size-4" /> {t("Invoices and payments are visible to the owner, admins and the accountant.")}</p>
      )}
    </div>
  );
}
