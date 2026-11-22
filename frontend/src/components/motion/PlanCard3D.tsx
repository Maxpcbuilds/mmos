import { useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/lib/auth";
import { PHASE_LABEL } from "@/lib/billing";
import type { Catalog, PlanLimits, PlanOut, SubscriptionOut } from "@/lib/billing";
import { formatDate } from "@/lib/format";
import { msg, useT } from "@/lib/i18n";
import type { Translate } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { trialBadge } from "@/components/billing/Plans";
import { prefersReducedMotion, sceneAllowedHere, sceneFailed } from "./support";
import type { CardFace, CardTheme, PlanCardScene } from "./plan-card.js";

const CARD_LIMITS: { key: keyof PlanLimits; label: string; monthly?: boolean }[] = [
  { key: "users", label: msg("Team members") },
  { key: "customers", label: msg("Customers") },
  { key: "invoices_per_month", label: msg("GST invoices"), monthly: true },
  { key: "ai_requests_per_month", label: msg("AI requests"), monthly: true },
  { key: "whatsapp_per_month", label: msg("WhatsApp reminders"), monthly: true },
];

/** "11/2026" from an ISO date, like the dates on a bank card. */
const monthYear = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

function cardFace(t: Translate, plan: PlanOut, catalog: Catalog, sub: SubscriptionOut, holder: string, since: string | undefined): CardFace {
  const current = plan.key === sub.plan;
  const badge = current
    ? sub.phase === "free" || sub.phase === "active" ? t("Current plan") : `${t("Current plan")} · ${t(PHASE_LABEL[sub.phase])}`
    : plan.trial_days > 0 && sub.can_start_trial ? trialBadge(t, plan.trial_days)
    : plan.popular ? t("Most popular") : "";
  const limits = CARD_LIMITS
    .filter(({ key }) => key !== "whatsapp_per_month" || (catalog.whatsapp_available && plan.limits.whatsapp_per_month > 0))
    .map(({ key, label, monthly }) => {
      const value = plan.limits[key];
      return { label: t(label), value: value == null ? t("Unlimited") : monthly ? t("{n} / month", { n: value.toLocaleString("en-IN") }) : value.toLocaleString("en-IN") };
    });
  const dates = [since ? t("Member since {date}", { date: monthYear(since) }) : ""];
  if (current && sub.phase === "trial" && sub.trial_ends_at) dates.push(t("Trial ends {date}", { date: formatDate(sub.trial_ends_at) }));
  else if (current && sub.next_charge_at && (sub.phase === "active" || sub.phase === "trial_converting")) dates.push(t("Renews {date}", { date: formatDate(sub.next_charge_at) }));
  return {
    theme: plan.key as CardTheme,
    name: plan.name,
    tagline: t(plan.tagline),
    price: `₹${plan.price_inr.toLocaleString("en-IN")}`,
    per: t("/month"),
    badge,
    limits,
    holder,
    dates: dates.filter(Boolean).join(" · "),
  };
}

/**
 * Plan & billing: the chosen plan as a holographic membership card that turns over when another plan is picked.
 * three.js loads when this mounts (only on the Plan & billing tab). Without motion, Data Saver or WebGL it shows nothing;
 * every detail on the card is also written out as text right below it.
 */
export function PlanCard3D({ plan, catalog, sub, className }: { plan: PlanOut; catalog: Catalog; sub: SubscriptionOut; className?: string }) {
  const { t } = useT();
  const org = useMe().data?.organization;
  const [allowed] = useState(sceneAllowedHere);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<PlanCardScene | null>(null);
  const face = useMemo(() => cardFace(t, plan, catalog, sub, org?.name ?? "", org?.created_at), [t, plan, catalog, sub, org?.name, org?.created_at]);
  // The card repaints only when what it shows changes (the subscription refetches every few minutes).
  const faceKey = JSON.stringify(face);
  const faceRef = useRef(face);
  useEffect(() => { faceRef.current = face; }, [face]);

  useEffect(() => {
    const host = hostRef.current;
    if (!allowed || !host) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const { createPlanCard } = await import("./plan-card.js");
        if (controller.signal.aborted) return;
        const scene = await createPlanCard({ host, face: faceRef.current, reduce: prefersReducedMotion(), signal: controller.signal });
        sceneRef.current = scene;
        scene.setFace(faceRef.current);
        setState("ready");
      } catch (error) {
        if (sceneFailed(error) && !controller.signal.aborted) setState("failed");
      }
    })();
    return () => { controller.abort(); sceneRef.current?.destroy(); sceneRef.current = null; };
  }, [allowed]);

  useEffect(() => { sceneRef.current?.setFace(faceRef.current); }, [faceKey]);

  if (!allowed || state === "failed") return null;
  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={`${t("{plan} plan", { plan: plan.name })} · ₹${plan.price_inr.toLocaleString("en-IN")}${t("/month")}`}
      data-testid="plan-card-3d"
      data-state={state}
      className={cn(
        "relative h-[300px] cursor-pointer touch-pan-y overflow-hidden rounded-2xl border border-neutral-200 bg-[radial-gradient(ellipse_70%_65%_at_50%_45%,#FFFFFF,#EEF4F4_75%)] sm:h-[340px]",
        className,
      )}
    >
      {state === "loading" && <span className="absolute inset-0 m-auto h-[46%] w-[58%] animate-pulse rounded-2xl bg-neutral-900/[0.03]" />}
    </div>
  );
}
