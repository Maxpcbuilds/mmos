import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { Brain, IndianRupee, Users, LineChart, Workflow, FlaskConical, Clock } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useMe } from "@/lib/auth";
import { SEGMENT_LABELS } from "@/lib/customers";
import type { AgentKey, InvoiceStatus, Segment } from "@/lib/demo-data";

/** The MAXIMUMOS mark: an M whose right side climbs, with a dot just past the high point (the latest point
 *  on a rising chart). Bright teal with a sky-blue dot in the app (Lagoon), amber in the admin console. The same
 *  drawing is in public/favicon.svg.
 *  Keep the dot on the rising line's path and clear of the right leg: straight above the leg it reads as "Mi". */
export function BrandMark({ className, tone = "brand" }: { className?: string; tone?: "brand" | "amber" }) {
  return (
    <svg
      viewBox="0 0 40 40"
      aria-hidden="true"
      focusable="false"
      data-testid="brand-mark"
      className={cn("shrink-0", tone === "amber" ? "text-amber-600" : "text-brand-500", className)}
    >
      <path d="M6.15 35.64V21.64L17.15 31.64L28.15 15.64V35.64" fill="none" stroke="currentColor" strokeWidth={5.6} strokeLinejoin="round" />
      <circle cx="34.25" cy="6.77" r="2.6" className={tone === "amber" ? "fill-amber-500" : "fill-sky"} />
    </svg>
  );
}

/** The logo. `onDark` for the dark teal menu and panels: white lettering with a bright "OS". */
export function Logo({ className, to = "/", onDark = false }: { className?: string; to?: string; onDark?: boolean }) {
  return (
    <Link to={to} data-testid="brand-logo-link" className={cn("flex items-center gap-2.5 group", className)}>
      <BrandMark className="size-8" />
      <span className={cn("font-display text-[17px] font-semibold tracking-[0.14em]", onDark ? "text-white" : "text-neutral-900")}>
        MAXIMUM<span className={onDark ? "text-menu-icon" : "text-brand-600"}>OS</span>
      </span>
    </Link>
  );
}

export function DemoBadge({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span
      data-testid="demo-mode-badge"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-sky-400/70 bg-sky-50 px-2.5 py-1 tabular-nums text-xs font-medium text-sky-800 whitespace-nowrap",
        className,
      )}
    >
      <FlaskConical className="size-3" />
      {compact ? "Demo" : "Demo mode · Sample data"}
    </span>
  );
}

export function PhaseTag({ phase, label, className }: { phase: number | string; label?: string; className?: string }) {
  return (
    <span
      data-testid={`phase-tag-${String(phase).replace(/\W+/g, "-")}`}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-amber-100/80 bg-neutral-100 px-2 py-0.5 tabular-nums text-xs font-medium text-amber-700 whitespace-nowrap",
        className,
      )}
    >
      <Clock className="size-3" />
      {label ?? "Planned"} · Phase {phase}
    </span>
  );
}

// Lagoon status colours; each is always shown with its word.
const statusStyles: Record<InvoiceStatus, string> = {
  paid: "bg-ok-bg text-ok border-ok-line",
  partial: "bg-warn-bg text-warn border-warn-line",
  overdue: "bg-bad-bg text-bad border-bad-line",
  draft: "bg-neu-bg text-neu border-neu-line",
  sent: "bg-info-bg text-info border-info-line",
};
const statusLabel: Record<InvoiceStatus, string> = {
  paid: "Paid",
  partial: "Partially paid",
  overdue: "Overdue",
  draft: "Draft",
  sent: "Sent",
};
export function StatusBadge({ status }: { status: InvoiceStatus }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap transition-colors duration-200", statusStyles[status])}>
      <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
      {statusLabel[status]}
    </span>
  );
}

const segStyles: Record<Segment, string> = {
  retainer: "bg-info-bg text-info border-info-line",
  project: "bg-brand-100 text-brand-700 border-brand-200",
  lead: "bg-warn-bg text-warn border-warn-line",
  inactive: "bg-neu-bg text-neu border-neu-line",
};
export function SegmentBadge({ segment }: { segment: Segment }) {
  const { t } = useT();
  return (
    <span className={cn("inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap", segStyles[segment])}>{t(SEGMENT_LABELS[segment])}</span>
  );
}

export const agentMeta: Record<AgentKey, { icon: LucideIcon; color: string; bg: string }> = {
  business: { icon: Brain, color: "text-brand-700", bg: "bg-brand-500/10 border-brand-500/30" },
  finance: { icon: IndianRupee, color: "text-sky-700", bg: "bg-sky-500/10 border-sky-500/30" },
  customer: { icon: Users, color: "text-violet-700", bg: "bg-violet-500/10 border-violet-500/30" },
  sales: { icon: LineChart, color: "text-amber-700", bg: "bg-amber-500/10 border-amber-500/30" },
  automation: { icon: Workflow, color: "text-rose-700", bg: "bg-rose-500/10 border-rose-500/30" },
};

export function AgentIcon({ agent, className }: { agent: AgentKey; className?: string }) {
  const m = agentMeta[agent];
  const Icon = m.icon;
  return (
    <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg border", m.bg, className)}>
      <Icon className={cn("size-4", m.color)} />
    </span>
  );
}

/** A page's title, as in the Lime Night design: a small capitals line above it with the place and the financial
 *  year ("FINANCE · FY 2026-27"), a big Geist title, one line on what the page is for, and the page's main actions. */
export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode }) {
  const fy = useMe().data?.organization.fy_label;
  const above = [eyebrow, fy].filter(Boolean).join(" · ");
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
      <div className="min-w-0">
        {above && <p className="eyebrow mb-2.5" data-testid="page-eyebrow">{above}</p>}
        <h1 data-testid="page-title" className="text-[2rem] leading-[1.1] text-neutral-900 sm:text-[2.625rem]">{title}</h1>
        {description && <p className="mt-2.5 max-w-2xl text-base text-neutral-600">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

/** Reports and Sales Analytics share one menu item ("Reports"); this switches between the two pages. */
export function ReportsTabs() {
  const { t } = useT();
  const items = [
    { to: "/app/reports", label: t("Reports"), id: "reports" },
    { to: "/app/analytics", label: t("Sales Analytics"), id: "analytics" },
  ];
  return (
    <nav aria-label={t("Reports")} className="mb-5 inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-neutral-200 bg-surface p-1" data-testid="reports-tabs">
      {items.map((it) => (
        <NavLink
          key={it.to}
          to={it.to}
          end
          data-testid={`reports-tab-${it.id}`}
          className={({ isActive }) => cn("whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors duration-200", isActive ? "bg-raised text-neutral-900" : "text-neutral-600 hover:text-neutral-900")}
        >
          {it.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Panel({ children, className, testId, hover }: { children: ReactNode; className?: string; testId?: string; hover?: boolean }) {
  return (
    <div data-testid={testId} className={cn("panel p-5", hover && "panel-hover", className)}>
      {children}
    </div>
  );
}

export function PanelTitle({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h3 className="text-base font-semibold text-neutral-900">{title}</h3>
        {sub && <p className="mt-0.5 text-xs text-neutral-500">{sub}</p>}
      </div>
      {right}
    </div>
  );
}


// Quick and short, so content never feels like it is waiting on an animation.
export const fadeUp = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.22, ease: "easeOut" as const } },
};
export const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.035 } } };

export function ChartTooltipBox({ title, rows }: { title?: string; rows: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="rounded-lg border border-neutral-300 bg-sunken px-3 py-2 text-xs shadow-xl">
      {title && <p className="mb-1 font-medium text-neutral-800">{title}</p>}
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2 text-neutral-700">
          {r.color && <span className="size-2 rounded-full" style={{ background: r.color }} />}
          <span className="text-neutral-600">{r.label}</span>
          <span className="ml-auto tabular-nums text-neutral-900">{r.value}</span>
        </p>
      ))}
    </div>
  );
}

export function SampleNote({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p data-testid={testId} className="flex items-center gap-1.5 text-xs text-neutral-500">
      <FlaskConical className="size-3 text-sky-700" /> {children}
    </p>
  );
}

/** Chart series colours for Lime Night's dark cards. Each pair drawn together (billed+collected, billed+expenses,
 *  billed+forecast) passes the colour-blind, lightness and chroma checks on the card colour #0C110D (dataviz
 *  validator, 22 Nov). Billed is a deeper lime so it carries the same weight as its partner; a chart with one line
 *  alone (Home) uses the bright lime. Lime next to orange fails for red-green colour blindness, so expenses are pink.
 *  "previous" (the same month last year) is a quiet grey reference. */
export const chartColors = {
  revenue: "#7CA11D",
  profit: "#4A8FE0",
  expense: "#D46A9E",
  forecast: "#A078E6",
  previous: "#646D60",
  grid: "rgba(255,255,255,0.07)",
  axis: "#838B7F",
};
