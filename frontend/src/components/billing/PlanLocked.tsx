import { Link } from "react-router-dom";
import { ArrowRight, Lock } from "lucide-react";
import { Panel } from "@/components/common";
import { buttonVariants } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { useRequiredPlanName } from "@/lib/billing";
import { cn } from "@/lib/utils";

/** Shown instead of a feature the current plan doesn't include. Nothing is hidden or deleted — it just isn't part of this plan. */
export function PlanLocked({ feature, title, description, testId, compact = false }: {
  feature: string; title: string; description: string; testId?: string; compact?: boolean;
}) {
  const me = useMe().data;
  const planName = useRequiredPlanName(feature) ?? "a higher";
  const isOwner = me?.user.role === "owner";
  const action = isOwner ? (
    <Link to="/app/settings?tab=billing" className={cn(buttonVariants({ size: "sm" }), "gap-1.5 bg-sky-500 text-[#0B0F19] hover:bg-sky-400")} data-testid="plan-locked-upgrade">
      See plans <ArrowRight className="size-3.5" />
    </Link>
  ) : (
    <p className="text-xs text-slate-500" data-testid="plan-locked-ask-owner">Ask the business owner to upgrade.</p>
  );
  if (compact) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-700 p-3.5" data-testid={testId}>
        <p className="flex items-start gap-2 text-xs text-slate-300"><Lock className="mt-0.5 size-3.5 shrink-0 text-slate-400" /> <span><b className="text-slate-100">{title}</b> is part of the {planName} plan. {description}</span></p>
        {action}
      </div>
    );
  }
  return (
    <Panel testId={testId} className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-slate-700 bg-slate-800/50"><Lock className="size-4 text-slate-300" /></span>
        <div>
          <p className="text-sm font-semibold text-slate-100">{title} is part of the {planName} plan</p>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-slate-400">{description}</p>
        </div>
      </div>
      {action}
    </Panel>
  );
}
