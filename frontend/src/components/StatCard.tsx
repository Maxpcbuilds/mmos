import { motion } from "motion/react";
import type { LucideIcon } from "lucide-react";
import { fadeUp } from "@/components/common";
import { cn } from "@/lib/utils";

// Kept apart from components/common.tsx: it is the one shared piece that animates with the motion library,
// and the landing page imports common.tsx without needing that library.
// Lime Night figure card: an icon tile and label, a big Geist figure, and the change as a small pill.
// `featured` gives the one card that matters most on a page its lime edge and glow.
export function StatCard({ label, value, delta, tone = "neutral", icon: Icon, testId, hint, featured }: {
  label: string;
  value: string;
  delta?: string;
  tone?: "up" | "down" | "neutral" | "warn";
  icon: LucideIcon;
  testId: string;
  hint?: string;
  featured?: boolean;
}) {
  const toneCls = { up: "bg-brand-100 text-brand-500", down: "bg-bad-bg text-bad", neutral: "bg-neu-bg text-neu", warn: "bg-warn-bg text-warn" }[tone];
  return (
    <motion.div
      variants={fadeUp}
      data-testid={testId}
      className={cn("panel panel-hover relative flex min-w-0 flex-col gap-3 overflow-hidden p-5", featured && "glow-card")}
    >
      <div className="flex items-center gap-2.5 text-sm font-medium text-neutral-600">
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-[9px]", featured ? "bg-brand-100 text-brand-500" : "bg-white/[0.06] text-neutral-900")}>
          <Icon className="size-[17px]" />
        </span>
        <span className="min-w-0 leading-snug [overflow-wrap:anywhere]">{label}</span>
      </div>
      <p className="truncate font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-neutral-900" data-testid={`${testId}-value`}>{value}</p>
      {(delta || hint) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          {delta && <span className={cn("rounded-full px-2 py-0.5 font-semibold", toneCls)}>{delta}</span>}
          {hint && <span className="text-neutral-500">{hint}</span>}
        </div>
      )}
    </motion.div>
  );
}
