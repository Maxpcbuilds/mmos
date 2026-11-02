import type { ReactNode } from "react";
import { motion } from "motion/react";
import { Link } from "react-router-dom";
import { Brain, IndianRupee, Users, LineChart, Workflow, FlaskConical, Clock } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentKey, InvoiceStatus, Segment } from "@/lib/demo-data";

export function Logo({ className, to = "/" }: { className?: string; to?: string }) {
  return (
    <Link to={to} data-testid="brand-logo-link" className={cn("flex items-center gap-2.5 group", className)}>
      <span className="relative grid size-8 place-items-center rounded-lg bg-gradient-to-br from-sky-400 to-violet-500 shadow-[0_0_18px_rgba(56,189,248,0.25)]">
        <span className="font-heading text-[15px] font-bold text-[#0B0F19]">M</span>
      </span>
      <span className="font-heading text-[17px] font-semibold tracking-[0.14em] text-slate-100">
        MAXIMUM<span className="text-sky-400">OS</span>
      </span>
    </Link>
  );
}

export function DemoBadge({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span
      data-testid="demo-mode-badge"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-indigo-600/70 bg-[#1E1B4B] px-2.5 py-1 font-mono text-[11px] font-medium text-indigo-200 whitespace-nowrap",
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
        "inline-flex items-center gap-1 rounded-full border border-amber-900/80 bg-[#18181B] px-2 py-0.5 font-mono text-[10.5px] font-medium text-amber-300 whitespace-nowrap",
        className,
      )}
    >
      <Clock className="size-3" />
      {label ?? "Planned"} · Phase {phase}
    </span>
  );
}

const statusStyles: Record<InvoiceStatus, string> = {
  paid: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
  partial: "bg-sky-500/10 text-sky-300 border-sky-500/30",
  overdue: "bg-red-500/10 text-red-300 border-red-500/30",
  draft: "bg-slate-500/10 text-slate-300 border-slate-500/30",
  sent: "bg-violet-500/10 text-violet-300 border-violet-500/30",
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
    <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", statusStyles[status])}>
      {statusLabel[status]}
    </span>
  );
}

const segStyles: Record<Segment, string> = {
  retainer: "bg-sky-500/10 text-sky-300 border-sky-500/30",
  project: "bg-violet-500/10 text-violet-300 border-violet-500/30",
  lead: "bg-amber-500/10 text-amber-300 border-amber-500/30",
  inactive: "bg-slate-500/10 text-slate-400 border-slate-500/30",
};
export function SegmentBadge({ segment }: { segment: Segment }) {
  return (
    <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize", segStyles[segment])}>{segment}</span>
  );
}

export const agentMeta: Record<AgentKey, { icon: LucideIcon; color: string; bg: string }> = {
  business: { icon: Brain, color: "text-sky-300", bg: "bg-sky-500/10 border-sky-500/30" },
  finance: { icon: IndianRupee, color: "text-emerald-300", bg: "bg-emerald-500/10 border-emerald-500/30" },
  customer: { icon: Users, color: "text-violet-300", bg: "bg-violet-500/10 border-violet-500/30" },
  sales: { icon: LineChart, color: "text-amber-300", bg: "bg-amber-500/10 border-amber-500/30" },
  automation: { icon: Workflow, color: "text-rose-300", bg: "bg-rose-500/10 border-rose-500/30" },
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

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="eyebrow mb-2">{eyebrow}</p>
        <h1 data-testid="page-title" className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-50">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-slate-400">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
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
        <h3 className="text-base font-semibold text-slate-100">{title}</h3>
        {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function StatCard({ label, value, delta, tone = "neutral", icon: Icon, testId, hint }: {
  label: string;
  value: string;
  delta?: string;
  tone?: "up" | "down" | "neutral" | "warn";
  icon: LucideIcon;
  testId: string;
  hint?: string;
}) {
  const toneCls = { up: "text-emerald-300", down: "text-red-300", neutral: "text-slate-400", warn: "text-amber-300" }[tone];
  return (
    <motion.div
      variants={fadeUp}
      data-testid={testId}
      className="panel panel-hover relative overflow-hidden p-5"
    >
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-slate-400">{label}</p>
        <span className="grid size-8 place-items-center rounded-lg border border-slate-700/60 bg-slate-800/50">
          <Icon className="size-4 text-sky-300" />
        </span>
      </div>
      <p className="mt-3 font-mono text-2xl font-semibold tracking-tight text-white" data-testid={`${testId}-value`}>{value}</p>
      <div className="mt-1.5 flex items-center gap-2 text-xs">
        {delta && <span className={toneCls}>{delta}</span>}
        {hint && <span className="text-slate-500">{hint}</span>}
      </div>
    </motion.div>
  );
}

export const fadeUp = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: "easeOut" as const } },
};
export const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.07 } } };

export function ChartTooltipBox({ title, rows }: { title?: string; rows: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="rounded-lg border border-slate-700 bg-[#0F172A]/95 px-3 py-2 text-xs shadow-xl backdrop-blur">
      {title && <p className="mb-1 font-medium text-slate-200">{title}</p>}
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2 text-slate-300">
          {r.color && <span className="size-2 rounded-full" style={{ background: r.color }} />}
          <span className="text-slate-400">{r.label}</span>
          <span className="ml-auto font-mono text-slate-100">{r.value}</span>
        </p>
      ))}
    </div>
  );
}

export function SampleNote({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p data-testid={testId} className="flex items-center gap-1.5 text-[11px] text-slate-500">
      <FlaskConical className="size-3 text-indigo-300" /> {children}
    </p>
  );
}

export const chartColors = {
  revenue: "#38BDF8",
  profit: "#34D399",
  expense: "#F87171",
  forecast: "#A78BFA",
  grid: "#1E293B",
  axis: "#64748B",
};
