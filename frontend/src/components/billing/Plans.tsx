import { useState } from "react";
import type { ReactNode } from "react";
import { Bot, Check, ChevronDown, Clock, FileText, MessageCircle, Minus, Users, UserRound } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Catalog, PlanLimits, PlanOut } from "@/lib/billing";
import { formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { msg, useT } from "@/lib/i18n";
import type { Translate } from "@/lib/i18n";

const limitText = (t: Translate, value: number | null) => (value == null ? t("Unlimited") : value.toLocaleString("en-IN"));
const WHATSAPP_ROW = msg("WhatsApp reminders");
const LIMIT_ROWS: { key: keyof PlanLimits; label: string; icon: LucideIcon; monthly?: boolean }[] = [
  { key: "users", label: msg("Team members"), icon: UserRound },
  { key: "customers", label: msg("Customers"), icon: Users },
  { key: "invoices_per_month", label: msg("GST invoices"), icon: FileText, monthly: true },
  { key: "ai_requests_per_month", label: msg("AI requests"), icon: Bot, monthly: true },
];

/** "1 month free" for the launch offer's 30 days, otherwise "14-day free trial". */
export const trialBadge = (t: Translate, days: number) => (days === 30 ? t("1 month free") : t("{n}-day free trial", { n: days }));

export function PlanCard({ plan, current, footer, compact }: { plan: PlanOut; current?: boolean; footer?: ReactNode; compact?: boolean }) {
  const { t } = useT();
  return (
    <div
      data-testid={`plan-card-${plan.key}`}
      className={cn(
        "relative flex flex-col rounded-2xl border p-5",
        current ? "border-mint-500/50 bg-mint-500/[0.05]" : plan.trial_days ? "border-teal-500/40 bg-gradient-to-b from-teal-500/[0.07] to-transparent" : plan.popular ? "border-mint-500/30" : "border-neutral-800",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold text-neutral-100">{plan.name}</h3>
        {current && <span className="rounded-full bg-mint-500/15 px-2 py-0.5 text-[10.5px] font-medium text-mint-200" data-testid={`plan-current-${plan.key}`}>{t("Current plan")}</span>}
        {!current && plan.trial_days > 0 && <span className="rounded-full bg-teal-500/20 px-2 py-0.5 text-[10.5px] font-medium text-teal-200" data-testid={`plan-trial-badge-${plan.key}`}>{trialBadge(t, plan.trial_days)}</span>}
        {!current && plan.popular && <span className="rounded-full bg-mint-500/15 px-2 py-0.5 text-[10.5px] font-medium text-mint-200">{t("Most popular")}</span>}
      </div>
      <p className="mt-0.5 text-sm text-neutral-500">{t(plan.tagline)}</p>
      <div className="mt-4">
        <p className="flex items-baseline gap-1">
          <span className="font-heading text-3xl font-bold text-white" data-testid={`plan-price-${plan.key}`}>₹{plan.price_inr.toLocaleString("en-IN")}</span>
          <span className="text-sm text-neutral-500">{t("/month")}</span>
        </p>
        <p className="mt-0.5 text-[11px] text-neutral-500" data-testid={`plan-price-gst-${plan.key}`}>
          {plan.price_inr === 0 ? t("Free forever · no card needed")
            : plan.price_with_gst_paise > plan.price_paise ? t("{price} incl. 18% GST · cancel any time", { price: formatINR(plan.price_with_gst_paise) })
            : t("Billed monthly · cancel any time")}
        </p>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2" data-testid={`plan-limits-${plan.key}`}>
        {LIMIT_ROWS.map(({ key, label, icon: Icon, monthly }) => (
          <div key={key} className="rounded-lg border border-neutral-800 bg-sunken/60 px-2.5 py-2">
            <dt className="flex items-center gap-1 text-[10.5px] text-neutral-500"><Icon className="size-3" />{t(label)}</dt>
            <dd className="font-mono text-sm text-neutral-100">{limitText(t, plan.limits[key])}{plan.limits[key] != null && monthly ? <span className="text-[10px] text-neutral-500"> / {t("month")}</span> : null}</dd>
          </div>
        ))}
      </dl>

      {!compact && (
        <>
          <p className="mt-5 text-[11px] font-medium uppercase tracking-wider text-neutral-500">{t("What's included")}</p>
          <ul className="mt-2 flex flex-col gap-1.5 text-sm" data-testid={`plan-included-${plan.key}`}>
            {plan.included.map((f) => <li key={f} className="flex gap-2 text-neutral-300"><Check className="mt-0.5 size-4 shrink-0 text-emerald-400" />{t(f)}</li>)}
          </ul>
          {plan.coming_soon.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1.5 text-xs" data-testid={`plan-soon-${plan.key}`}>
              {plan.coming_soon.map((f) => <li key={f} className="flex gap-2 text-neutral-500"><Clock className="mt-0.5 size-3.5 shrink-0 text-amber-300/80" /><span>{t(f)} <span className="whitespace-nowrap text-amber-300/80">· {t("coming soon")}</span></span></li>)}
            </ul>
          )}
        </>
      )}
      {footer && <div className="mt-auto pt-5">{footer}</div>}
    </div>
  );
}

export function PlanComparison({ catalog, current }: { catalog: Catalog; current?: string }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-6" data-testid="plan-comparison">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex items-center gap-1.5 text-sm text-mint-300 hover:text-mint-200" data-testid="plan-comparison-toggle">
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} /> {open ? t("Hide everything in each plan") : t("Compare everything in each plan")}
      </button>
      {open && (
        <div className="mt-3 overflow-x-auto rounded-xl border border-neutral-800">
          <table className="w-full min-w-[640px] text-sm" data-testid="plan-comparison-table">
            <thead>
              <tr className="border-b border-neutral-800 bg-sunken/80 text-left">
                <th className="px-4 py-3 font-medium text-neutral-400">{t("Feature")}</th>
                {catalog.plans.map((p) => (
                  <th key={p.key} className={cn("px-3 py-3 text-center font-semibold", p.key === current ? "text-mint-300" : "text-neutral-100")}>
                    {p.name}<span className="block text-[11px] font-normal text-neutral-500">{t("₹{price}/mo", { price: p.price_inr.toLocaleString("en-IN") })}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {LIMIT_ROWS.map(({ key, label, monthly }) => (
                <tr key={key} className="border-b border-neutral-800/70">
                  <td className="px-4 py-2.5 text-neutral-300">{t(label)}{monthly ? ` / ${t("month")}` : ""}</td>
                  {catalog.plans.map((p) => <td key={p.key} className="px-3 py-2.5 text-center font-mono text-neutral-200">{limitText(t, p.limits[key])}</td>)}
                </tr>
              ))}
              {catalog.whatsapp_available && (
                <tr className="border-b border-neutral-800/70" data-testid="plan-compare-whatsapp">
                  <td className="px-4 py-2.5 text-neutral-300"><span className="inline-flex items-center gap-1.5"><MessageCircle className="size-3.5 text-neutral-500" />{t(WHATSAPP_ROW)} / {t("month")}</span></td>
                  {catalog.plans.map((p) => (
                    <td key={p.key} className="px-3 py-2.5 text-center font-mono text-neutral-200">
                      {p.limits.whatsapp_per_month ? p.limits.whatsapp_per_month.toLocaleString("en-IN") : <Minus className="mx-auto size-4 text-neutral-600" aria-label={t("Not included")} />}
                    </td>
                  ))}
                </tr>
              )}
              {catalog.features.map((row) => (
                <tr key={row.key} className="border-b border-neutral-800/70 last:border-0">
                  <td className="px-4 py-2.5 text-neutral-300">{t(row.label)}</td>
                  {catalog.plans.map((p) => {
                    const value = row.values[p.key];
                    return (
                      <td key={p.key} className="px-3 py-2.5 text-center">
                        {value === true ? <Check className="mx-auto size-4 text-emerald-400" aria-label={t("Included")} />
                          : value === "soon" ? <span className="text-[11px] text-amber-300/90">{t("Soon")}</span>
                          : <Minus className="mx-auto size-4 text-neutral-600" aria-label={t("Not included")} />}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-neutral-800 px-4 py-2.5 text-[11px] text-neutral-500">{catalog.gst_rate_pct > 0 ? t("Prices are per month and exclude {rate}% GST, which is added at checkout.", { rate: catalog.gst_rate_pct }) : t("Prices are per month, and the price you see is what you pay.")}{catalog.features.some((row) => Object.values(row.values).includes("soon")) && ` ${t("Features marked Soon switch on automatically when they launch, at no extra cost.")}`}</p>
        </div>
      )}
    </div>
  );
}
