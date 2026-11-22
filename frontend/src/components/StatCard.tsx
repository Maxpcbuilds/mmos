import { motion } from "motion/react";
import type { LucideIcon } from "lucide-react";
import { fadeUp } from "@/components/common";

// Kept apart from components/common.tsx: it is the one shared piece that animates with the motion library,
// and the landing page imports common.tsx without needing that library.
export function StatCard({ label, value, delta, tone = "neutral", icon: Icon, testId, hint }: {
  label: string;
  value: string;
  delta?: string;
  tone?: "up" | "down" | "neutral" | "warn";
  icon: LucideIcon;
  testId: string;
  hint?: string;
}) {
  const toneCls = { up: "text-emerald-700", down: "text-red-700", neutral: "text-neutral-600", warn: "text-amber-700" }[tone];
  return (
    <motion.div
      variants={fadeUp}
      data-testid={testId}
      className="panel panel-hover relative overflow-hidden p-5"
    >
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-neutral-600">{label}</p>
        <span className="grid size-8 place-items-center rounded-lg border border-neutral-300/60 bg-neutral-200/50">
          <Icon className="size-4 text-brand-700" />
        </span>
      </div>
      <p className="mt-3 tabular-nums text-2xl font-semibold tracking-tight text-neutral-900" data-testid={`${testId}-value`}>{value}</p>
      <div className="mt-1.5 flex items-center gap-2 text-xs">
        {delta && <span className={toneCls}>{delta}</span>}
        {hint && <span className="text-neutral-500">{hint}</span>}
      </div>
    </motion.div>
  );
}
