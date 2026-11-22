import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { ArrowRight, Lock } from "lucide-react";
import { Panel } from "@/components/common";
import { buttonVariants } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { useRequiredPlanName } from "@/lib/billing";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

/** Shown instead of a feature the current plan doesn't include. Nothing is hidden or deleted — it just isn't part of this plan. */
export function PlanLocked({ feature, title, description, testId, compact = false }: {
  feature: string; title: string; description: string; testId?: string; compact?: boolean;
}) {
  const { t, tx } = useT();
  const me = useMe().data;
  const planName = useRequiredPlanName(feature);
  const partOf = (name: ReactNode) => (planName
    ? tx("{feature} is part of the {plan} plan.", { feature: name, plan: planName })
    : tx("{feature} is part of a higher plan.", { feature: name }));
  const isOwner = me?.user.role === "owner";
  const action = isOwner ? (
    <Link to="/app/settings?tab=billing" className={cn(buttonVariants({ size: "sm" }), "gap-1.5 bg-brand-600 text-on-fill hover:bg-brand-700")} data-testid="plan-locked-upgrade">
      {t("See plans")} <ArrowRight className="size-3.5" />
    </Link>
  ) : (
    <p className="text-xs text-neutral-500" data-testid="plan-locked-ask-owner">{t("Ask the business owner to upgrade.")}</p>
  );
  if (compact) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-neutral-300 p-3.5" data-testid={testId}>
        <p className="flex items-start gap-2 text-xs text-neutral-700"><Lock className="mt-0.5 size-3.5 shrink-0 text-neutral-600" /> <span>{partOf(<b className="text-neutral-900">{title}</b>)} {description}</span></p>
        {action}
      </div>
    );
  }
  return (
    <Panel testId={testId} className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-neutral-300 bg-neutral-200/50"><Lock className="size-4 text-neutral-700" /></span>
        <div>
          <p className="text-sm font-semibold text-neutral-900">{partOf(title)}</p>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-neutral-600">{description}</p>
        </div>
      </div>
      {action}
    </Panel>
  );
}
