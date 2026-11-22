// Home: one calm, short screen that answers "what needs me today?". Kept minimal on purpose: many owners are older
// and new to software, and a busy dashboard overwhelms them.
// - A brand-new business sees only the setup steps.
// - After that: the next setup step (if any), two money figures, and up to three things to do today (grouped from
//   reminders, payment claims, follow-ups and drafts, with "Show all"). Charts, spending and invoices live on their
//   own pages, one tap away.
// What each person sees follows their role: staff never see money, accountants never open Customers.
import { useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import {
  BadgeCheck, BarChart3, BellRing, Bot, CalendarClock, CheckCircle2, ChevronDown, ChevronRight, FileText, Plus,
  PhoneCall, UserPlus, Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { useFinanceSummary, useInvoices, useReminderQueue } from "@/lib/finance";
import type { InvoiceOut, ReminderQueue } from "@/lib/finance";
import { useAnalyticsSummary } from "@/lib/analytics";
import type { MonthPoint } from "@/lib/analytics";
import { usePaymentClaims, usePaymentSettings } from "@/lib/payments";
import type { PaymentClaimOut } from "@/lib/payments";
import { useCustomers } from "@/lib/customers";
import type { CustomerOut } from "@/lib/customers";
import { errorMessage, useMe } from "@/lib/auth";
import type { MeOut, MessageOut } from "@/lib/auth";
import { apiPost } from "@/lib/api";
import { Panel } from "@/components/common";
import { buttonVariants } from "@/components/ui/button";
import { formatDate, formatINR, formatINR0 } from "@/lib/format";
import { cn } from "@/lib/utils";
import { daysText, msg, useLang, useT } from "@/lib/i18n";
import type { Lang, Translate } from "@/lib/i18n";

const LOCALE: Record<Lang, string> = { en: "en-IN", ta: "ta-IN", ml: "ml-IN", hi: "hi-IN" };

type Tone = "red" | "amber" | "brand" | "sky" | "neutral";
const TONE: Record<Tone, string> = {
  red: "border-red-500/30 bg-red-500/10 text-red-700",
  amber: "border-amber-500/30 bg-amber-500/10 text-amber-700",
  brand: "border-brand-500/30 bg-brand-500/10 text-brand-700",
  sky: "border-sky-500/30 bg-sky-500/10 text-sky-700",
  neutral: "border-neutral-300 bg-neutral-200/60 text-neutral-700",
};

interface Task { id: string; tone: Tone; icon: LucideIcon; title: string; detail: string; action: string; to: string }
interface SetupStep { id: string; title: string; detail: string; done: boolean; action: string; to?: string; onAction?: () => void; busy?: boolean }

function greetingKey(): string {
  const h = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  return h < 12 ? msg("Good morning, {name}") : h < 17 ? msg("Good afternoon, {name}") : msg("Good evening, {name}");
}

/** "Thursday, 19 November" in the language on screen, from the server's date (Asia/Kolkata). */
function longDate(iso: string, lang: Lang): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
}

/** A month key ("2026-11") as "November" / "Nov" in the language on screen. */
function monthName(key: string, lang: Lang, style: "long" | "short"): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { month: style, timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`));
}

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

function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-neutral-200/60", className)} />;
}

/** One big figure with what it means underneath. The whole box opens the page with the detail. */
function MoneyFigure({ to, label, value, sub, testId }: { to: string; label: string; value: string; sub: ReactNode; testId: string }) {
  return (
    <Link to={to} data-testid={testId} className="group flex min-w-0 flex-col gap-1.5 p-5 transition-colors duration-200 hover:bg-neutral-50 focus-visible:bg-neutral-50 focus-visible:outline-none sm:p-6">
      <span className="flex items-center justify-between gap-2 text-base text-neutral-600">
        {label}
        <ChevronRight className="size-5 shrink-0 text-neutral-400 transition-transform group-hover:translate-x-0.5 group-hover:text-neutral-600" aria-hidden="true" />
      </span>
      <span className="truncate text-[2rem] font-semibold leading-tight tabular-nums text-neutral-950 sm:text-[2.25rem]" data-testid={`${testId}-value`}>{value}</span>
      <span className="text-sm">{sub}</span>
    </Link>
  );
}

/** Two numbers only: what customers owe, and what came in this month. Spending, net cash and the chart live in Reports. */
function MoneyCard({ lang }: { lang: Lang }) {
  const { t } = useT();
  const summary = useFinanceSummary();
  const analytics = useAnalyticsSummary(6);
  if (summary.isPending || analytics.isPending) {
    return <div className="grid overflow-hidden rounded-2xl border border-neutral-200 bg-surface sm:grid-cols-2">{[0, 1].map((i) => <div key={i} className="p-6"><Skeleton className="h-4 w-32" /><Skeleton className="mt-3 h-9 w-40" /><Skeleton className="mt-3 h-3.5 w-28" /></div>)}</div>;
  }
  const months = analytics.data?.months ?? [];
  const current: MonthPoint | undefined = months[months.length - 1];
  const month = current ? monthName(current.month, lang, "long") : "";
  const overdue = summary.data?.overdue_paise ?? 0;
  return (
    <section aria-label={t("Money at a glance")} className="grid divide-y divide-neutral-200 overflow-hidden rounded-2xl border border-neutral-200 bg-surface shadow-[0_1px_2px_rgba(16,32,31,0.04)] sm:grid-cols-2 sm:divide-x sm:divide-y-0" data-testid="home-money">
      <MoneyFigure
        to="/app/finance?tab=reminders" testId="home-to-collect" label={t("Customers owe you")} value={formatINR0(summary.data?.outstanding_paise ?? 0)}
        sub={overdue > 0 ? <span className="font-medium text-red-700">{t("{amount} is overdue", { amount: formatINR0(overdue) })}</span> : <span className="text-emerald-700">{t("Nothing overdue")}</span>}
      />
      <MoneyFigure
        to="/app/finance" testId="home-collected" label={t("Received in {month}", { month })} value={formatINR0(current?.collected_paise ?? 0)}
        sub={<span className="text-neutral-500">{t("This month so far")}</span>}
      />
    </section>
  );
}

const TODAY_SHOWN = 3;

function TodayList({ tasks, loading }: { tasks: Task[]; loading: boolean }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const shown = all ? tasks : tasks.slice(0, TODAY_SHOWN);
  return (
    <Panel className="p-0" testId="home-today">
      <div className="flex items-baseline justify-between gap-3 px-5 pb-3 pt-5 sm:px-6">
        <h2 className="text-xl font-semibold text-neutral-950">{t("To do today")}</h2>
        {!loading && tasks.length > 0 && <span className="text-sm text-neutral-600" data-testid="home-today-count">{tasks.length === 1 ? t("1 thing needs you") : t("{n} things need you", { n: tasks.length })}</span>}
      </div>
      {loading ? (
        <div className="flex flex-col gap-4 border-t border-neutral-200 p-5">{[0, 1, 2].map((i) => <div key={i} className="flex items-center gap-3"><Skeleton className="size-11 rounded-xl" /><div className="flex-1"><Skeleton className="h-4 w-1/2" /><Skeleton className="mt-2 h-3.5 w-1/3" /></div></div>)}</div>
      ) : tasks.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-t border-neutral-200 px-5 py-10 text-center" data-testid="home-today-empty">
          <span className="grid size-12 place-items-center rounded-2xl bg-emerald-50 text-emerald-700"><CheckCircle2 className="size-6" /></span>
          <p className="mt-1 text-lg font-medium text-neutral-900">{t("You're all caught up")}</p>
          <p className="max-w-sm text-base text-neutral-600">{t("Overdue payments, follow-ups and unsent drafts will show up here when they need you.")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-neutral-200 border-t border-neutral-200">
          {shown.map((task) => (
            <li key={task.id} data-testid={`home-task-${task.id}`}>
              {/* The whole row is the link (a big target on a phone); the button look is only a label for it. */}
              <Link to={task.to} className="group flex items-center gap-4 px-5 py-4 transition-colors duration-200 hover:bg-neutral-50 focus-visible:bg-neutral-50 focus-visible:outline-none sm:px-6">
                <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl border", TONE[task.tone])}><task.icon className="size-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold leading-snug text-neutral-900">{task.title}</span>
                  <span className="mt-0.5 block text-sm leading-snug text-neutral-600">{task.detail}</span>
                </span>
                <span className={cn(buttonVariants({ variant: "outline" }), "hidden px-5 group-hover:border-neutral-500 sm:inline-flex")} data-testid={`home-task-${task.id}-action`}>{task.action}</span>
                <ChevronRight className="size-6 shrink-0 text-neutral-500 sm:hidden" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!loading && tasks.length > TODAY_SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className="flex w-full items-center justify-center gap-1.5 border-t border-neutral-200 px-5 py-3.5 text-base font-medium text-brand-700 transition-colors hover:bg-neutral-50 hover:text-brand-800" data-testid="home-today-toggle" aria-expanded={all}>
          {all ? t("Show fewer") : t("Show all {n}", { n: tasks.length })}
          <ChevronDown className={cn("size-5 transition-transform", all && "rotate-180")} aria-hidden="true" />
        </button>
      )}
    </Panel>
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

/** First day: every step, one after another. */
function SetupGuide({ steps }: { steps: SetupStep[] }) {
  const { t } = useT();
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  return (
    <Panel className="p-0" testId="home-setup">
      <div className="px-5 pb-5 pt-5 sm:px-6">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-semibold text-neutral-950">{t("Get your business ready")}</h2>
          <span className="text-sm text-neutral-600" data-testid="home-setup-progress">{t("{done} of {total} done", { done, total: steps.length })}</span>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-neutral-200">
          <div className="h-full rounded-full bg-brand-600 transition-[width] duration-500" style={{ width: `${(done / Math.max(steps.length, 1)) * 100}%` }} />
        </div>
      </div>
      <ol className="border-t border-neutral-200">
        {steps.map((step, i) => {
          const isNext = step === next;
          return (
            <li key={step.id} className={cn("flex gap-4 border-b border-neutral-200 px-5 py-5 last:border-b-0 sm:px-6", isNext && "bg-brand-50/60")} data-testid={`setup-step-${step.id}`} data-done={step.done}>
              {step.done
                ? <CheckCircle2 className="mt-0.5 size-7 shrink-0 text-emerald-700" aria-label={t("Done")} />
                : <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold", isNext ? "bg-brand-600 text-white" : "border border-neutral-400 text-neutral-600")}>{i + 1}</span>}
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-3">
                <div className="min-w-[12rem] flex-1">
                  <p className={cn("text-lg font-medium", step.done ? "text-neutral-500" : "text-neutral-900")}>{step.title}</p>
                  {!step.done && <p className="mt-0.5 text-base leading-relaxed text-neutral-600">{step.detail}</p>}
                </div>
                {!step.done && <StepAction step={step} primary={isNext} />}
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

/** After the first day: only the next unfinished step, as one line (the rest wait their turn). */
function NextStep({ steps }: { steps: SetupStep[] }) {
  const { t } = useT();
  const next = steps.find((s) => !s.done);
  if (!next) return null;
  const done = steps.filter((s) => s.done).length;
  return (
    <section className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-brand-200 bg-brand-50 px-5 py-4 sm:px-6" data-testid="home-setup-compact" aria-label={t("Finish setting up")}>
      <div className="min-w-[12rem] flex-1" data-testid={`setup-step-${next.id}`}>
        <p className="text-sm font-medium text-brand-800" data-testid="home-setup-progress">{t("Finish setting up · {done} of {total} done", { done, total: steps.length })}</p>
        <p className="mt-0.5 text-lg font-semibold text-neutral-900">{next.title}</p>
      </div>
      <StepAction step={next} primary />
    </section>
  );
}

export default function Overview() {
  const me = useMe().data;
  if (!me) return null;
  return <Home me={me} />;
}

function Home({ me }: { me: MeOut }) {
  const { t } = useT();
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

  // Settled = loaded or failed; a failed load never counts as "no customers yet", so it can't trigger the first-day view.
  const loaded = customersQuery.isSuccess && (!money || invoicesQuery.isSuccess);
  const settled = !customersQuery.isPending && (!money || !invoicesQuery.isPending);
  const setup = useSetupSteps(me, settled ? { customers: customers.length, invoices: invoices.length } : null);
  const steps = setup.steps;
  const firstDay = loaded && !!steps && customers.length === 0 && invoices.length === 0;

  const tasksLoading = customersQuery.isPending || (money && (invoicesQuery.isPending || queueQuery.isPending));
  const tasks = buildTasks(t, {
    today: me.today, queue: queueQuery.data, claims: claimsQuery.data ?? [], customers, invoices, money, followUps: customersAccess,
  });

  const name = me.user.name.split(" ")[0];
  const overdue = money ? queueQuery.data?.overdue_paise ?? 0 : 0;
  const summary = !setup.ready ? " "
    : firstDay ? t("Let's get your business ready. It takes about five minutes.")
    : tasksLoading ? " "
    : [
        overdue > 0 ? t("{amount} is overdue.", { amount: formatINR0(overdue) }) : "",
        tasks.length === 0 ? t("You're all caught up.") : tasks.length === 1 ? t("1 thing needs you today.") : t("{n} things need you today.", { n: tasks.length }),
      ].filter(Boolean).join(" ");

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-5">
        <div>
          <p className="text-base text-neutral-600" data-testid="home-date">{longDate(me.today, lang)}</p>
          <h1 data-testid="page-title" className="mt-1 text-3xl font-semibold tracking-tight text-neutral-950 sm:text-[2.5rem] sm:leading-tight">{t(greetingKey(), { name })}</h1>
          <p className="mt-2 text-lg text-neutral-700" data-testid="home-summary">{summary}</p>
        </div>
        {/* On the first day the setup steps already lead to these two, so they'd only repeat. */}
        {!firstDay && (canInvoice || customersAccess) && (
          <div className="grid gap-3 sm:flex">
            {canInvoice && (
              <Link to="/app/finance?new=invoice" className={cn(buttonVariants({ size: "lg" }), "h-14 px-7 text-lg")} data-testid="home-new-invoice">
                <Plus className="size-5" /> {t("New invoice")}
              </Link>
            )}
            {customersAccess && (
              <Link to="/app/customers?new=customer" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-14 px-7 text-lg")} data-testid="home-add-customer">
                <UserPlus className="size-5" /> {t("Add customer")}
              </Link>
            )}
          </div>
        )}
      </header>

      {!setup.ready ? (
        <div className="flex flex-col gap-6" data-testid="home-loading" aria-busy="true">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : firstDay && steps ? (
        <SetupGuide steps={steps} />
      ) : (
        <>
          {steps && <NextStep steps={steps} />}
          {money && <MoneyCard lang={lang} />}
          <TodayList tasks={tasks} loading={tasksLoading} />
          <nav aria-label={t("More")} className="flex flex-wrap gap-x-6 gap-y-3 pt-1" data-testid="home-more">
            <Link to="/app/assistant" className="inline-flex min-h-11 items-center gap-2 text-base font-medium text-brand-700 hover:text-brand-800" data-testid="home-ask">
              <Bot className="size-5" /> {t("Ask the AI assistant")}
            </Link>
            {money && (
              <Link to="/app/reports" className="inline-flex min-h-11 items-center gap-2 text-base font-medium text-brand-700 hover:text-brand-800" data-testid="home-reports">
                <BarChart3 className="size-5" /> {t("Money reports")}
              </Link>
            )}
          </nav>
        </>
      )}
      {setup.ready && !money && (
        <p className="flex items-center gap-2 text-sm text-neutral-500" data-testid="home-staff-note"><Wallet className="size-4" /> {t("Invoices and payments are visible to the owner, admins and the accountant.")}</p>
      )}
    </div>
  );
}
