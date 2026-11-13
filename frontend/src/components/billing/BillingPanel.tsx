import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BadgeCheck, CalendarClock, CreditCard, FlaskConical, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Panel, PanelTitle } from "@/components/common";
import { PlanCard, PlanComparison } from "@/components/billing/Plans";
import { ChangePlanDialog } from "@/components/billing/PlanChange";
import { BillsPanel, UsagePanel } from "@/components/billing/UsageAndBills";
import { apiPost } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { BILLING_KEY, PHASE_LABEL, openRazorpayCheckout, usePlans, useSubscription } from "@/lib/billing";
import type { CheckoutOut, CheckoutVerifyIn, PaidPlanKey, PlanOut, SubscriptionOut } from "@/lib/billing";
import { ASSISTANT_KEY } from "@/lib/assistant";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";

const PHASE_TONE: Record<SubscriptionOut["phase"], string> = {
  free: "bg-slate-500/15 text-slate-300", trial: "bg-violet-500/20 text-violet-200", trial_converting: "bg-amber-500/15 text-amber-200",
  activating: "bg-sky-500/15 text-sky-200", active: "bg-emerald-500/15 text-emerald-200", past_due: "bg-red-500/15 text-red-200", cancelled: "bg-amber-500/15 text-amber-200", complimentary: "bg-emerald-500/15 text-emerald-200",
};
const EVENT_LABEL: Record<string, string> = {
  "trial.started": "Free trial started", "autopay.checkout_started": "Autopay setup opened", "autopay.authorized": "Autopay authorised",
  "billing.cancelled": "Cancelled", "subscription.charged": "Payment received", "subscription.activated": "Plan activated",
  "subscription.authenticated": "Mandate confirmed", "subscription.pending": "Payment failed — retrying", "subscription.halted": "Payments stopped",
  "subscription.cancelled": "Cancelled at provider", "subscription.completed": "Subscription completed",
  "switch.checkout_started": "Plan change started", "switch.authorized": "Plan change authorised", "switch.cancelled": "Plan change cancelled",
};

function SimulatedCheckout({ checkout, onDone }: { checkout: CheckoutOut | null; onDone: (result: CheckoutVerifyIn | null) => void }) {
  return (
    <Dialog open={!!checkout} onOpenChange={(open) => !open && onDone(null)}>
      <DialogContent className="border-amber-500/40 bg-[#0F172A]" data-testid="simulated-checkout">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-slate-50"><FlaskConical className="size-4 text-amber-300" /> Simulated autopay (local preview)</DialogTitle>
          <DialogDescription>No real payment provider is connected here. In production this step is Razorpay's secure window for UPI Autopay, cards or e-mandate.</DialogDescription>
        </DialogHeader>
        {checkout && <p className="rounded-lg border border-slate-800 p-3 text-sm text-slate-300">{checkout.description}</p>}
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={() => onDone(null)} data-testid="simulated-checkout-cancel">Close</Button>
          <Button className="bg-amber-400 text-[#0B0F19] hover:bg-amber-300" data-testid="simulated-checkout-authorise"
            onClick={() => checkout && onDone({ razorpay_payment_id: "pay_simulated", razorpay_subscription_id: checkout.subscription_id, razorpay_signature: "simulated" })}>
            Authorise (simulated)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SwitchNotice({ sub, onCancelSwitch, busy, planName }: { sub: SubscriptionOut; onCancelSwitch: () => void; busy: boolean; planName: (key: string) => string }) {
  const sw = sub.switch;
  if (!sw) return null;
  const name = planName(sw.plan);
  const text = sw.status === "failed"
    ? `The payment for ${name} didn't go through, so your plan hasn't changed.`
    : sw.status === "pending"
      ? `A change to ${name} was started but autopay wasn't approved yet.`
      : sw.kind === "upgrade"
        ? `Upgrading to ${name} — waiting for Razorpay to confirm the payment. This usually takes a minute.`
        : `${name} starts on ${sw.starts_at ? formatDate(sw.starts_at) : "your next billing date"}. You keep ${sub.plan_name} until then.`;
  return (
    <div className={cn("mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm", sw.status === "failed" ? "border-red-500/30 bg-red-500/[0.05] text-red-100" : "border-sky-500/30 bg-sky-500/[0.05] text-sky-100")} data-testid="billing-switch">
      <span className="flex items-center gap-2">{sw.status === "authorized" && sw.kind === "upgrade" ? <Loader2 className="size-4 animate-spin" /> : <CalendarClock className="size-4" />} {text}</span>
      {sub.can_manage && (
        <Button variant="outline" size="sm" disabled={busy} onClick={onCancelSwitch} data-testid="billing-switch-cancel">{sw.status === "failed" ? "Dismiss" : "Cancel change"}</Button>
      )}
    </div>
  );
}

function StatusCard({ sub, trialPlan, onTrial, onAutopay, onCancel, onCancelSwitch, planName, busy }: {
  sub: SubscriptionOut; trialPlan: PlanOut | undefined; onTrial: () => void; onAutopay: (plan: PaidPlanKey) => void; onCancel: () => void;
  onCancelSwitch: () => void; planName: (key: string) => string; busy: boolean;
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const trialPrice = trialPlan ? formatINR(trialPlan.price_with_gst_paise) : "";
  const canPayTrialPlan = !!trialPlan && sub.gateway.plans_available.includes(trialPlan.key as PaidPlanKey);
  const autopayOn = sub.autopay_status === "authorized";
  const cancellable = sub.can_manage && (sub.phase === "active" || sub.phase === "past_due" || ((sub.phase === "trial" || sub.phase === "trial_converting") && (sub.autopay_status === "authorized" || sub.autopay_status === "pending")));
  const usedDays = sub.trial_days_left != null && trialPlan ? trialPlan.trial_days - sub.trial_days_left : 0;

  return (
    <Panel testId="billing-status" className={cn(sub.phase === "trial" && "border-violet-500/30 bg-gradient-to-br from-violet-500/[0.06] to-[#111827]")}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold text-slate-100" data-testid="billing-current-plan">{sub.plan_name} plan</h3>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", PHASE_TONE[sub.phase])} data-testid="billing-phase">{PHASE_LABEL[sub.phase]}</span>
        {autopayOn && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-200" data-testid="billing-autopay-on"><BadgeCheck className="size-3" /> Autopay on</span>}
      </div>

      <div className="mt-3 text-sm text-slate-300" data-testid="billing-status-body">
        {sub.phase === "free" && sub.can_start_trial && trialPlan && (
          <p>Try <b className="text-white">{trialPlan.name}</b> free for {trialPlan.trial_days} days — no card needed. When the trial ends, set up autopay to keep it ({trialPrice}/month incl. GST), or do nothing and you'll simply stay on Free.</p>
        )}
        {sub.phase === "free" && !sub.can_start_trial && sub.trial_used && sub.trial_ends_at && <p>Your free trial ended on {formatDate(sub.trial_ends_at)}. You're on Free — upgrade any time.</p>}
        {sub.phase === "free" && !sub.can_start_trial && !sub.trial_used && sub.trial_blocker && <p className="text-slate-400">{sub.trial_blocker}</p>}
        {sub.phase === "trial" && sub.trial_ends_at && (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p><b className="font-mono text-lg text-white" data-testid="billing-trial-days">{sub.trial_days_left}</b> day{sub.trial_days_left === 1 ? "" : "s"} left · ends {formatDate(sub.trial_ends_at)}</p>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-violet-400 to-sky-400" style={{ width: `${Math.min(100, (usedDays / Math.max(trialPlan?.trial_days ?? 14, 1)) * 100)}%` }} /></div>
            <p className="mt-3 text-slate-400" data-testid="billing-trial-next">
              {autopayOn
                ? <>Autopay is on. Your first charge of <b className="text-slate-100">{sub.next_charge_paise != null ? formatINR(sub.next_charge_paise) : trialPrice}</b> happens on <b className="text-slate-100">{formatDate(sub.trial_ends_at)}</b>. Cancel before then and you won't be charged.</>
                : <>To keep {sub.plan_name} after {formatDate(sub.trial_ends_at)}, set up autopay ({trialPrice}/month incl. GST, first charge on {formatDate(sub.trial_ends_at)}). Without it you'll move to Free automatically — nothing is charged.</>}
            </p>
            {sub.autopay_status === "failed" && <p className="mt-2 flex items-center gap-1.5 text-xs text-red-300"><AlertTriangle className="size-3.5" /> The last autopay attempt failed. Please set it up again.</p>}
          </>
        )}
        {sub.phase === "trial_converting" && <p>Your trial has ended and we're collecting the first payment{sub.next_charge_paise ? ` of ${formatINR(sub.next_charge_paise)}` : ""}. Your plan stays on meanwhile.</p>}
        {sub.phase === "activating" && <p className="flex items-center gap-2"><Loader2 className="size-4 animate-spin text-sky-300" /> Autopay authorised — activating your plan. This usually takes a minute.</p>}
        {sub.phase === "active" && <p>{sub.next_charge_at ? <>Renews on <b className="text-white">{formatDate(sub.next_charge_at)}</b> via autopay. </> : null}{sub.can_change_plan ? "To change plan, pick one below — upgrades start now with a refund for unused days; downgrades start on your next billing date." : null}</p>}
        {sub.phase === "cancelled" && sub.access_until && !sub.switch && <p>Cancelled. You keep {sub.plan_name} until <b className="text-white">{formatDate(sub.access_until)}</b>, then move to Free. Your data stays safe. {sub.can_change_plan ? "Changed your mind? Pick a plan below to continue from that date." : null}</p>}
        {sub.phase === "complimentary" && sub.comp_until && <p data-testid="billing-comp">{sub.plan_name} is complimentary from MAXIMUMOS until <b className="text-white">{formatDate(sub.comp_until)}</b>. After that you return to {planName(sub.base_plan ?? "free")}{sub.base_phase === "trial" ? " (your trial)" : ""} — nothing is charged for these months.</p>}
        <SwitchNotice sub={sub} onCancelSwitch={onCancelSwitch} busy={busy} planName={planName} />
        {sub.phase === "past_due" && sub.access_until && <p className="text-red-200">A payment failed. Your bank or card will be retried; {sub.plan_name} stays on until {formatDate(sub.access_until)}.</p>}
      </div>

      {sub.can_manage ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {sub.phase === "free" && sub.can_start_trial && (
            <Button onClick={onTrial} disabled={busy} className="gap-1.5 bg-violet-500 text-white hover:bg-violet-400" data-testid="billing-start-trial"><Sparkles className="size-4" /> Start {trialPlan?.trial_days ?? 14}-day free trial</Button>
          )}
          {sub.phase === "trial" && !autopayOn && trialPlan && (
            <Button onClick={() => onAutopay(trialPlan.key as PaidPlanKey)} disabled={busy || !canPayTrialPlan} className="gap-1.5 bg-sky-500 text-[#0B0F19] hover:bg-sky-400" data-testid="billing-setup-autopay"><CreditCard className="size-4" /> Set up autopay</Button>
          )}
          {cancellable && (confirmCancel ? (
            <span className="flex flex-wrap items-center gap-2 text-xs text-slate-300" data-testid="billing-cancel-confirm">
              {sub.phase === "active" || sub.phase === "past_due" ? `Cancel? You keep ${sub.plan_name} until ${sub.access_until ? formatDate(sub.access_until) : "the period ends"}.` : "Turn off autopay? Your trial continues; you'll move to Free when it ends."}
              <Button variant="destructive" size="sm" disabled={busy} onClick={() => { setConfirmCancel(false); onCancel(); }} data-testid="billing-cancel-yes">{sub.phase === "active" || sub.phase === "past_due" ? "Cancel plan" : "Turn off autopay"}</Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(false)} data-testid="billing-cancel-no">Keep it</Button>
            </span>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setConfirmCancel(true)} data-testid="billing-cancel">{sub.phase === "active" || sub.phase === "past_due" ? "Cancel plan" : "Turn off autopay"}</Button>
          ))}
          {sub.phase === "trial" && !autopayOn && !canPayTrialPlan && <p className="text-xs text-slate-500" data-testid="billing-payments-off">Online payments aren't switched on yet — your trial keeps running normally.</p>}
        </div>
      ) : (
        <p className="mt-4 text-xs text-slate-500" data-testid="billing-owner-only">Only the business owner can change the plan or payment settings.</p>
      )}
    </Panel>
  );
}

export function BillingPanel() {
  const me = useMe().data;
  const qc = useQueryClient();
  const catalogQuery = usePlans();
  const subQuery = useSubscription();
  const [simulated, setSimulated] = useState<{ checkout: CheckoutOut; resolve: (r: CheckoutVerifyIn | null) => void } | null>(null);
  const [changeTo, setChangeTo] = useState<PaidPlanKey | null>(null);
  const runCheckout = (checkout: CheckoutOut) => (checkout.mode === "simulated"
    ? new Promise<CheckoutVerifyIn | null>((resolve) => setSimulated({ checkout, resolve }))
    : openRazorpayCheckout(checkout));
  const subKey = [...BILLING_KEY, "subscription", me?.user.id, me?.organization.id];
  const applySub = (sub: SubscriptionOut) => {
    qc.setQueryData(subKey, sub);
    void qc.invalidateQueries({ queryKey: [...ASSISTANT_KEY, "usage"] });
  };

  const startTrial = useMutation({
    mutationFn: () => apiPost<SubscriptionOut>("/billing/trial"),
    onSuccess: (sub) => { applySub(sub); toast.success(`${sub.plan_name} trial started`, { description: `Free until ${sub.trial_ends_at ? formatDate(sub.trial_ends_at) : ""} — no card needed.` }); },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const autopay = useMutation({
    mutationFn: async (plan: PaidPlanKey) => {
      const checkout = await apiPost<CheckoutOut>("/billing/checkout", { plan });
      const response = await runCheckout(checkout);
      if (!response) return null;
      return apiPost<SubscriptionOut>("/billing/checkout/verify", response);
    },
    onSuccess: (sub) => {
      if (!sub) { toast("Autopay setup closed", { description: "Nothing was charged. You can set it up any time." }); return; }
      applySub(sub);
      toast.success("Autopay is on", { description: sub.next_charge_at ? `First charge on ${formatDate(sub.next_charge_at)}.` : "Your plan activates as soon as the payment is confirmed." });
    },
    onError: (err) => toast.error(err instanceof Error && !("status" in err) ? err.message : errorMessage(err)),
  });
  const cancelSwitch = useMutation({
    mutationFn: () => apiPost<SubscriptionOut>("/billing/change/cancel"),
    onSuccess: (sub) => { applySub(sub); toast.success("Plan change cancelled", { description: "Nothing more will be charged for it." }); },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const cancel = useMutation({
    mutationFn: () => apiPost<SubscriptionOut>("/billing/cancel"),
    onSuccess: (sub) => { applySub(sub); toast.success(sub.phase === "cancelled" ? "Plan cancelled" : "Autopay turned off", { description: "You won't be charged again." }); },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const catalog = catalogQuery.data;
  const sub = subQuery.data;
  if (!catalog || !sub) return <Panel testId="settings-billing"><p className="text-sm text-slate-500">{catalogQuery.isError || subQuery.isError ? "Couldn't load billing. Please refresh." : "Loading plans…"}</p></Panel>;
  const busy = startTrial.isPending || autopay.isPending || cancel.isPending || cancelSwitch.isPending;
  const planName = (key: string) => catalog.plans.find((p) => p.key === key)?.name ?? key;
  const trialPlan = catalog.plans.find((p) => p.key === catalog.trial_plan);
  const paidNow = sub.phase === "active" || sub.phase === "past_due" || sub.phase === "cancelled";

  const cta = (plan: PlanOut) => {
    if (plan.key === sub.plan && sub.phase !== "trial" && !(sub.phase === "cancelled" && sub.can_change_plan)) return <Button size="sm" variant="outline" disabled className="w-full" data-testid={`billing-cta-${plan.key}`}>Current plan</Button>;
    if (!sub.can_manage) return null;
    if (plan.key === "free") return null;
    if (plan.key === catalog.trial_plan && sub.can_start_trial) {
      return <Button size="sm" disabled={busy} onClick={() => startTrial.mutate()} className="w-full bg-violet-500 text-white hover:bg-violet-400" data-testid={`billing-cta-${plan.key}`}>Start {plan.trial_days}-day free trial</Button>;
    }
    if (paidNow) {
      if (sub.switch && (sub.switch.status === "pending" || sub.switch.status === "authorized")) {
        return <Button size="sm" variant="outline" disabled className="w-full" data-testid={`billing-cta-${plan.key}`}>{sub.switch.plan === plan.key ? "Change on its way" : "Change waiting"}</Button>;
      }
      const available = sub.gateway.plans_available.includes(plan.key as PaidPlanKey);
      const current = catalog.plans.find((p) => p.key === sub.plan);
      const up = current && plan.price_inr > current.price_inr && sub.phase === "active";
      const label = !available ? "Online payment coming soon" : plan.key === sub.plan ? `Continue on ${plan.name}` : up ? `Upgrade to ${plan.name}` : `Switch to ${plan.name}`;
      return (
        <Button size="sm" variant="outline" disabled={busy || !available || !sub.can_change_plan} onClick={() => setChangeTo(plan.key as PaidPlanKey)} className="w-full" data-testid={`billing-cta-${plan.key}`}>{label}</Button>
      );
    }
    const available = sub.gateway.plans_available.includes(plan.key as PaidPlanKey);
    const isTrialKeep = sub.phase === "trial" && plan.key === sub.trial_plan;
    if (isTrialKeep && sub.autopay_status === "authorized") return <Button size="sm" variant="outline" disabled className="w-full" data-testid={`billing-cta-${plan.key}`}>Autopay on</Button>;
    return (
      <Button size="sm" variant="outline" disabled={busy || !available} onClick={() => autopay.mutate(plan.key as PaidPlanKey)} className="w-full" data-testid={`billing-cta-${plan.key}`}>
        {!available ? "Online payment coming soon" : isTrialKeep ? "Keep after trial — set up autopay" : `Upgrade with autopay`}
      </Button>
    );
  };

  return (
    <div className="flex flex-col gap-6" data-testid="settings-billing">
      <StatusCard sub={sub} trialPlan={trialPlan} busy={busy} onTrial={() => startTrial.mutate()} onAutopay={(plan) => autopay.mutate(plan)} onCancel={() => cancel.mutate()}
        onCancelSwitch={() => cancelSwitch.mutate()} planName={planName} />
      <UsagePanel sub={sub} />

      <Panel>
        <PanelTitle title="Plans" sub="Everything each plan includes. Prices are per month; 18% GST is added at checkout." />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {catalog.plans.map((plan) => <PlanCard key={plan.key} plan={plan} current={plan.key === sub.plan} footer={cta(plan)} />)}
        </div>
        <PlanComparison catalog={catalog} current={sub.plan} />
        <p className="mt-4 flex items-start gap-2 text-xs text-slate-500"><CalendarClock className="mt-0.5 size-3.5 shrink-0" /> Autopay runs through Razorpay (UPI Autopay, cards or bank e-mandate). You get a notice before every charge and can cancel any time from this page.</p>
      </Panel>

      {sub.can_manage && sub.history.length > 0 && (
        <Panel testId="billing-history">
          <PanelTitle title="Billing activity" sub="Most recent first" />
          <ul className="divide-y divide-slate-800/80 text-sm">
            {sub.history.map((h) => (
              <li key={`${h.at}-${h.event}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-slate-200">{EVENT_LABEL[h.event] ?? h.event}{h.detail ? <span className="text-slate-500"> · {h.detail}</span> : null}</span>
                <span className="font-mono text-[11px] text-slate-500">{formatDate(h.at)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <BillsPanel enabled={me?.user.role === "owner" || me?.user.role === "accountant"} />
      <ChangePlanDialog plan={changeTo} currentName={sub.plan_name} onClose={() => setChangeTo(null)} runCheckout={runCheckout}
        onDone={(next) => { applySub(next); void qc.invalidateQueries({ queryKey: BILLING_KEY }); }} />
      <SimulatedCheckout checkout={simulated?.checkout ?? null} onDone={(result) => { simulated?.resolve(result); setSimulated(null); }} />
    </div>
  );
}
