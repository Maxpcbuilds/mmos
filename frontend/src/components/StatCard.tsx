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
  const toneCls = { up: "text-emerald-300", down: "text-red-300", neutral: "text-neutral-400", warn: "text-amber-300" }[tone];
  return (
    <motion.div
      variants={fadeUp}
      data-testid={testId}
      className="panel panel-hover relative overflow-hidden p-5"
    >
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-neutral-400">{label}</p>
        <span className="grid size-8 place-items-center rounded-lg border border-neutral-700/60 bg-neutral-800/50">
          <Icon className="size-4 text-mint-300" />
        </span>
      </div>
      <p className="mt-3 font-mono text-2xl font-semibold tracking-tight text-white" data-testid={`${testId}-value`}>{value}</p>
      <div className="mt-1.5 flex items-center gap-2 text-xs">
        {delta && <span className={toneCls}>{delta}</span>}
        {hint && <span className="text-neutral-500">{hint}</span>}
      </div>
    </motion.div>
  );
}
