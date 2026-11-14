// Settings → Plan & billing: pick a plan with pills, see what it includes on the left and exactly what it costs
// (and when) on the right, then one button (redesign, Nov 2026). The button runs the same actions as before:
// start the free trial, set up autopay, or open the plan-change window (which shows charge/refund before paying).
import { useState } from "react";
import { Bot, CalendarClock, FileText, Users, UserRound } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelTitle } from "@/components/common";
import { PlanComparison } from "@/components/billing/Plans";
import { ChoicePills, SummaryCard, SummaryChips, SummaryList, SummaryRows, SummaryTotal } from "@/components/flow";
import type { Catalog, PaidPlanKey, PlanKey, PlanLimits, PlanOut, SubscriptionOut } from "@/lib/billing";
import { formatDate, formatINR } from "@/lib/format";

const LIMITS: { key: keyof PlanLimits; label: string; chip: string; icon: LucideIcon; unit?: string }[] = [
  { key: "users", label: "Team members", chip: "team members", icon: UserRound },
  { key: "customers", label: "Customers", chip: "customers", icon: Users },
  { key: "invoices_per_month", label: "GST invoices", chip: "GST invoices", icon: FileText, unit: " / month" },
  { key: "ai_requests_per_month", label: "AI requests", chip: "AI requests", icon: Bot, unit: " / month" },
];
const limitText = (value: number | null, unit = "") => (value == null ? "Unlimited" : `${value.toLocaleString("en-IN")}${unit}`);

type Action = { label: string; run?: () => void; disabled?: boolean; note: string };

export function PlanPicker({ catalog, sub, busy, onStartTrial, onAutopay, onChange }: {
  catalog: Catalog; sub: SubscriptionOut; busy: boolean;
  onStartTrial: () => void; onAutopay: (plan: PaidPlanKey) => void; onChange: (plan: PaidPlanKey) => void;
}) {
  const trialPlan = catalog.plans.find((p) => p.key === catalog.trial_plan);
  const initial: PlanKey = sub.phase === "trial" && sub.trial_plan ? sub.trial_plan
    : sub.phase === "free" ? (sub.can_start_trial && trialPlan ? trialPlan.key : catalog.plans.find((p) => p.popular)?.key ?? "starter")
    : sub.plan;
  const [selected, setSelected] = useState<PlanKey>(initial);
  const plan = catalog.plans.find((p) => p.key === selected) ?? catalog.plans[0];
  const index = catalog.plans.indexOf(plan);
  const previous = index > 0 ? catalog.plans[index - 1] : undefined;
  const extras = previous ? plan.included.filter((f) => !previous.included.includes(f)) : plan.included;
  const current = catalog.plans.find((p) => p.key === sub.plan);
  const paidNow = sub.phase === "active" || sub.phase === "past_due" || sub.phase === "cancelled";
  const gst = plan.price_with_gst_paise - plan.price_paise;
  const action = planAction(plan);

  /** What the button does for this plan, given where the subscription is now (same rules as the old plan cards). */
  function planAction(p: PlanOut): Action {
    const available = sub.gateway.plans_available.includes(p.key as PaidPlanKey);
    const offline = "Online payments aren't switched on yet. Your current plan keeps working.";
    if (p.key === sub.plan && sub.phase !== "trial" && !(sub.phase === "cancelled" && sub.can_change_plan)) {
      return { label: "Your current plan", disabled: true, note: sub.next_charge_at ? `Renews on ${formatDate(sub.next_charge_at)} via autopay.` : "This is the plan you're on." };
    }
    if (p.key === "free") {
      return { label: "Free plan", disabled: true, note: paidNow ? "To move to Free, cancel your plan in the card above — you keep it until the period ends." : "Free forever. Nothing to set up." };
    }
    if (p.key === catalog.trial_plan && sub.can_start_trial) {
      return { label: `Start ${p.trial_days}-day free trial`, run: onStartTrial, disabled: busy, note: `Free for ${p.trial_days} days — no card needed. Afterwards keep it for ${formatINR(p.price_with_gst_paise)}/month with autopay, or do nothing and stay on Free.` };
    }
    if (paidNow) {
      if (sub.switch && (sub.switch.status === "pending" || sub.switch.status === "authorized")) {
        return { label: sub.switch.plan === p.key ? "Change on its way" : "A plan change is waiting", disabled: true, note: "Finish or cancel the change shown in the card above first." };
      }
      const up = current && p.price_inr > current.price_inr && sub.phase === "active";
      return {
        label: !available ? "Online payment not switched on yet" : p.key === sub.plan ? `Continue on ${p.name}` : up ? `Upgrade to ${p.name}` : `Switch to ${p.name}`,
        run: () => onChange(p.key as PaidPlanKey), disabled: busy || !available || !sub.can_change_plan,
        note: !available ? offline : up ? "Starts now. You get a refund for the unused days of your current plan — you'll see the exact amounts before paying." : "Starts on your next billing date; you keep your current plan until then.",
      };
    }
    const keepTrial = sub.phase === "trial" && p.key === sub.trial_plan;
    if (keepTrial && sub.autopay_status === "authorized") {
      return { label: "Autopay on", disabled: true, note: sub.trial_ends_at ? `First charge of ${formatINR(sub.next_charge_paise ?? p.price_with_gst_paise)} on ${formatDate(sub.trial_ends_at)}. Cancel before then and you won't be charged.` : "Autopay is on." };
    }
    return {
      label: !available ? "Online payment not switched on yet" : keepTrial ? "Keep after trial — set up autopay" : "Continue to payment",
      run: () => onAutopay(p.key as PaidPlanKey), disabled: busy || !available,
      note: !available ? offline : keepTrial && sub.trial_ends_at ? `Nothing is charged today. First charge on ${formatDate(sub.trial_ends_at)}, then monthly. Cancel any time.` : "Charged today through autopay (UPI Autopay, card or bank e-mandate), then every month. Cancel any time.",
    };
  }

  const options = catalog.plans.map((p) => ({
    value: p.key,
    label: p.name,
    hint: p.price_inr === 0 ? "₹0" : `₹${p.price_inr.toLocaleString("en-IN")}/mo${p.key === sub.plan && sub.phase !== "free" ? " · current" : p.trial_days && sub.can_start_trial ? " · free trial" : ""}`,
  }));

  return (
    <Panel testId="plan-picker-panel">
      <PanelTitle title="Choose your plan" sub={`Prices are per month; ${catalog.gst_rate_pct}% GST is added at checkout. Your data stays exactly as it is when you change plan.`} />
      <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="min-w-0">
          <ChoicePills value={selected} onChange={setSelected} options={options} testId="plan-picker" label="Plan" />
          <p className="mt-5 text-sm text-neutral-400">{plan.tagline}</p>
          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid={`plan-limits-${plan.key}`}>
            {LIMITS.map(({ key, label, icon: Icon, unit }) => (
              <div key={key} className="rounded-xl border border-neutral-800 bg-sunken px-3 py-2.5">
                <dt className="flex items-center gap-1.5 text-[11px] text-neutral-500"><Icon className="size-3.5" />{label}</dt>
                <dd className="mt-1 font-mono text-sm text-neutral-100">{limitText(plan.limits[key], plan.limits[key] != null ? unit : "")}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-[11px] font-medium uppercase tracking-wider text-neutral-500">Everything in {plan.name}</p>
          <ul className="mt-2 grid gap-x-6 gap-y-1.5 text-sm text-neutral-300 sm:grid-cols-2" data-testid={`plan-included-${plan.key}`}>
            {plan.included.map((f) => <li key={f} className="flex gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-mint-400" />{f}</li>)}
          </ul>
          <PlanComparison catalog={catalog} current={sub.plan} />
        </div>

        <div className="lg:sticky lg:top-24 lg:self-start">
          <SummaryCard
            testId="plan-summary"
            eyebrow={
              <div className="flex flex-wrap gap-1.5">
                {plan.key === sub.plan && sub.phase !== "free" && <span className="rounded-full bg-neutral-200 px-2.5 py-1 text-[11px] font-semibold text-neutral-700">Current plan</span>}
                {plan.popular && <span className="rounded-full bg-mint-600/10 px-2.5 py-1 text-[11px] font-semibold text-mint-800">Most popular</span>}
                {plan.trial_days > 0 && sub.can_start_trial && <span className="rounded-full bg-mint-600/10 px-2.5 py-1 text-[11px] font-semibold text-mint-800">{plan.trial_days}-day free trial</span>}
              </div>
            }
            title="MAXIMUMOS"
            accent={plan.name}
          >
            <p className="mt-3 text-[11px] font-medium uppercase tracking-wider text-neutral-600">{previous ? `Everything in ${previous.name}, plus` : "Includes"}</p>
            <SummaryList items={extras.slice(0, 5)} testId="plan-summary-extras" />
            <SummaryChips label="Limits" chips={LIMITS.map(({ key, chip, unit }) => `${limitText(plan.limits[key])} ${chip}${plan.limits[key] != null && unit ? unit : ""}`)} />
            {plan.price_inr > 0 ? (
              <>
                <SummaryRows rows={[
                  { label: `${plan.name} plan`, value: formatINR(plan.price_paise) },
                  { label: `GST (${catalog.gst_rate_pct}%)`, value: formatINR(gst) },
                ]} />
                <SummaryTotal label="Per month" value={formatINR(plan.price_with_gst_paise)} testId="plan-summary-total" note={action.note} />
              </>
            ) : (
              <SummaryTotal label="Per month" value="₹0" testId="plan-summary-total" note={action.note} />
            )}
            {sub.can_manage ? (
              <Button className="mt-5 h-12 w-full text-[0.95rem] disabled:bg-neutral-300 disabled:text-neutral-600 disabled:opacity-100"
                disabled={action.disabled || !action.run} onClick={action.run} data-testid={`billing-cta-${plan.key}`}>
                {action.label}
              </Button>
            ) : (
              <p className="mt-5 rounded-xl bg-neutral-200/70 p-3 text-xs text-neutral-700" data-testid="billing-owner-only-picker">Only the business owner can change the plan or payment settings.</p>
            )}
            <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-neutral-600"><CalendarClock className="mt-0.5 size-3.5 shrink-0" /> Autopay runs through Razorpay (UPI Autopay, cards or bank e-mandate). You get a notice before every charge and can cancel any time.</p>
          </SummaryCard>
        </div>
      </div>
    </Panel>
  );
}
