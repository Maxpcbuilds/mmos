import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BadgeCheck, CalendarClock, CreditCard, FlaskConical, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Panel, PanelTitle } from "@/components/common";
import { PlanPicker } from "@/components/billing/PlanPicker";
import { ChangePlanDialog } from "@/components/billing/PlanChange";
import { BillsPanel, UsagePanel } from "@/components/billing/UsageAndBills";
import { apiPost } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { BILLING_KEY, PHASE_LABEL, openRazorpayCheckout, trialPlansOf, usePlans, useSubscription } from "@/lib/billing";
import type { CheckoutOut, CheckoutVerifyIn, LaunchOffer, PaidPlanKey, PlanOut, SubscriptionOut } from "@/lib/billing";
import { ASSISTANT_KEY } from "@/lib/assistant";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { msg, useT } from "@/lib/i18n";

const PHASE_TONE: Record<SubscriptionOut["phase"], string> = {
  free: "bg-neutral-500/15 text-neutral-300", trial: "bg-teal-500/20 text-teal-200", trial_converting: "bg-amber-500/15 text-amber-200",
  activating: "bg-mint-500/15 text-mint-200", active: "bg-emerald-500/15 text-emerald-200", past_due: "bg-red-500/15 text-red-200", cancelled: "bg-amber-500/15 text-amber-200", complimentary: "bg-emerald-500/15 text-emerald-200",
};
const EVENT_LABEL: Record<string, string> = {
  "trial.started": msg("Free trial started"), "autopay.checkout_started": msg("Autopay setup opened"), "autopay.authorized": msg("Autopay authorised"),
  "billing.cancelled": msg("Cancelled"), "subscription.charged": msg("Payment received"), "subscription.activated": msg("Plan activated"),
  "subscription.authenticated": msg("Mandate confirmed"), "subscription.pending": msg("Payment failed — retrying"), "subscription.halted": msg("Payments stopped"),
  "subscription.cancelled": msg("Cancelled at provider"), "subscription.completed": msg("Subscription completed"),
  "switch.checkout_started": msg("Plan change started"), "switch.authorized": msg("Plan change authorised"), "switch.cancelled": msg("Plan change cancelled"),
};

function SimulatedCheckout({ checkout, onDone }: { checkout: CheckoutOut | null; onDone: (result: CheckoutVerifyIn | null) => void }) {
  return (
    <Dialog open={!!checkout} onOpenChange={(open) => !open && onDone(null)}>
      <DialogContent className="border-amber-500/40 bg-sunken" data-testid="simulated-checkout">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-neutral-50"><FlaskConical className="size-4 text-amber-300" /> Simulated autopay (local preview)</DialogTitle>
          <DialogDescription>No real payment provider is connected here. In production this step is Razorpay's secure window for UPI Autopay, cards or e-mandate.</DialogDescription>
        </DialogHeader>
        {checkout && <p className="rounded-lg border border-neutral-800 p-3 text-sm text-neutral-300">{checkout.description}</p>}
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={() => onDone(null)} data-testid="simulated-checkout-cancel">Close</Button>
          <Button className="bg-amber-400 text-canvas hover:bg-amber-300" data-testid="simulated-checkout-authorise"
            onClick={() => checkout && onDone({ razorpay_payment_id: "pay_simulated", razorpay_subscription_id: checkout.subscription_id, razorpay_signature: "simulated" })}>
            Authorise (simulated)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SwitchNotice({ sub, onCancelSwitch, busy, planName }: { sub: SubscriptionOut; onCancelSwitch: () => void; busy: boolean; planName: (key: string) => string }) {
  const { t } = useT();
  const sw = sub.switch;
  if (!sw) return null;
  const name = planName(sw.plan);
  const text = sw.status === "failed"
    ? t("The payment for {plan} didn't go through, so your plan hasn't changed.", { plan: name })
    : sw.status === "pending"
      ? t("A change to {plan} was started but autopay wasn't approved yet.", { plan: name })
      : sw.kind === "upgrade"
        ? t("Upgrading to {plan} — waiting for Razorpay to confirm the payment. This usually takes a minute.", { plan: name })
        : sw.starts_at
          ? t("{plan} starts on {date}. You keep {current} until then.", { plan: name, date: formatDate(sw.starts_at), current: sub.plan_name })
          : t("{plan} starts on your next billing date. You keep {current} until then.", { plan: name, current: sub.plan_name });
  return (
    <div className={cn("mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm", sw.status === "failed" ? "border-red-500/30 bg-red-500/[0.05] text-red-100" : "border-mint-500/30 bg-mint-500/[0.05] text-mint-100")} data-testid="billing-switch">
      <span className="flex items-center gap-2">{sw.status === "authorized" && sw.kind === "upgrade" ? <Loader2 className="size-4 animate-spin" /> : <CalendarClock className="size-4" />} {text}</span>
      {sub.can_manage && (
        <Button variant="outline" size="sm" disabled={busy} onClick={onCancelSwitch} data-testid="billing-switch-cancel">{sw.status === "failed" ? t("Dismiss") : t("Cancel change")}</Button>
      )}
    </div>
  );
}

function StatusCard({ sub, trialPlan, trials, offer, onTrial, onAutopay, onCancel, onCancelSwitch, planName, busy }: {
  sub: SubscriptionOut; trialPlan: PlanOut | undefined; trials: PlanOut[]; offer: LaunchOffer | null | undefined;
  onTrial: (plan: PaidPlanKey) => void; onAutopay: (plan: PaidPlanKey) => void; onCancel: () => void;
  onCancelSwitch: () => void; planName: (key: string) => string; busy: boolean;
}) {
  const { t, tx } = useT();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const trialPrice = trialPlan ? formatINR(trialPlan.price_with_gst_paise) : "";
  const canPayTrialPlan = !!trialPlan && sub.gateway.plans_available.includes(trialPlan.key as PaidPlanKey);
  const autopayOn = sub.autopay_status === "authorized";
  const cancellable = sub.can_manage && (sub.phase === "active" || sub.phase === "past_due" || ((sub.phase === "trial" || sub.phase === "trial_converting") && (sub.autopay_status === "authorized" || sub.autopay_status === "pending")));
  const totalDays = sub.trial_days_total || trialPlan?.trial_days || 14;
  const usedDays = sub.trial_days_left != null ? totalDays - sub.trial_days_left : 0;

  return (
    <Panel testId="billing-status" className={cn(sub.phase === "trial" && "border-teal-500/30 bg-gradient-to-br from-teal-500/[0.06] to-surface")}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold text-neutral-100" data-testid="billing-current-plan">{t("{plan} plan", { plan: sub.plan_name })}</h3>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", PHASE_TONE[sub.phase])} data-testid="billing-phase">{t(PHASE_LABEL[sub.phase])}</span>
        {autopayOn && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-200" data-testid="billing-autopay-on"><BadgeCheck className="size-3" /> {t("Autopay on")}</span>}
      </div>

      <div className="mt-3 text-sm text-neutral-300" data-testid="billing-status-body">
        {sub.phase === "free" && sub.can_start_trial && offer && trials.length > 1 && (
          <p data-testid="billing-offer">{tx("Launch offer: try {plans} free for 1 month — no card needed. Offer ends {date}. When the month ends, set up autopay to keep your plan, or do nothing and you'll simply stay on Free.", {
            plans: <b className="text-white">{trials.map((p) => p.name).join(" / ")}</b>, date: <b className="text-white">{formatDate(offer.last_day)}</b> })}</p>
        )}
        {sub.phase === "free" && sub.can_start_trial && !(offer && trials.length > 1) && trialPlan && (
          <p>{tx("Try {plan} free for {n} days — no card needed. When the trial ends, set up autopay to keep it ({price}/month), or do nothing and you'll simply stay on Free.", { plan: <b className="text-white">{trialPlan.name}</b>, n: trialPlan.trial_days, price: trialPrice })}</p>
        )}
        {sub.phase === "free" && !sub.can_start_trial && sub.trial_used && sub.trial_ends_at && <p>{t("Your free trial ended on {date}. You're on Free — upgrade any time.", { date: formatDate(sub.trial_ends_at) })}</p>}
        {sub.phase === "free" && !sub.can_start_trial && !sub.trial_used && sub.trial_blocker && <p className="text-neutral-400">{t(sub.trial_blocker)}</p>}
        {sub.phase === "trial" && sub.trial_ends_at && (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p>{tx(sub.trial_days_left === 1 ? "{n} day left · ends {date}" : "{n} days left · ends {date}", { n: <b className="font-mono text-lg text-white" data-testid="billing-trial-days">{sub.trial_days_left}</b>, date: formatDate(sub.trial_ends_at) })}</p>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-800"><div className="h-full rounded-full bg-gradient-to-r from-teal-400 to-mint-400" style={{ width: `${Math.min(100, (usedDays / Math.max(totalDays, 1)) * 100)}%` }} /></div>
            <p className="mt-3 text-neutral-400" data-testid="billing-trial-next">
              {autopayOn
                ? tx("Autopay is on. Your first charge of {amount} happens on {date}. Cancel before then and you won't be charged.", { amount: <b className="text-neutral-100">{sub.next_charge_paise != null ? formatINR(sub.next_charge_paise) : trialPrice}</b>, date: <b className="text-neutral-100">{formatDate(sub.trial_ends_at)}</b> })
                : t("To keep {plan} after {date}, set up autopay ({price}/month, first charge on {date}). Without it you'll move to Free automatically — nothing is charged.", { plan: sub.plan_name, date: formatDate(sub.trial_ends_at), price: trialPrice })}
            </p>
            {sub.autopay_status === "failed" && <p className="mt-2 flex items-center gap-1.5 text-xs text-red-300"><AlertTriangle className="size-3.5" /> {t("The last autopay attempt failed. Please set it up again.")}</p>}
          </>
        )}
        {sub.phase === "trial_converting" && <p>{sub.next_charge_paise ? t("Your trial has ended and we're collecting the first payment of {amount}. Your plan stays on meanwhile.", { amount: formatINR(sub.next_charge_paise) }) : t("Your trial has ended and we're collecting the first payment. Your plan stays on meanwhile.")}</p>}
        {sub.phase === "activating" && <p className="flex items-center gap-2"><Loader2 className="size-4 animate-spin text-mint-300" /> {t("Autopay authorised — activating your plan. This usually takes a minute.")}</p>}
        {sub.phase === "active" && <p>{sub.next_charge_at ? <>{tx("Renews on {date} via autopay.", { date: <b className="text-white">{formatDate(sub.next_charge_at)}</b> })} </> : null}{sub.can_change_plan ? t("To change plan, pick one below — upgrades start now with a refund for unused days; downgrades start on your next billing date.") : null}</p>}
        {sub.phase === "cancelled" && sub.access_until && !sub.switch && <p>{tx("Cancelled. You keep {plan} until {date}, then move to Free. Your data stays safe.", { plan: sub.plan_name, date: <b className="text-white">{formatDate(sub.access_until)}</b> })} {sub.can_change_plan ? t("Changed your mind? Pick a plan below to continue from that date.") : null}</p>}
        {sub.phase === "complimentary" && sub.comp_until && <p data-testid="billing-comp">{tx(sub.base_phase === "trial" ? "{plan} is complimentary from MAXIMUMOS until {date}. After that you return to {base} (your trial) — nothing is charged for these months." : "{plan} is complimentary from MAXIMUMOS until {date}. After that you return to {base} — nothing is charged for these months.", { plan: sub.plan_name, date: <b className="text-white">{formatDate(sub.comp_until)}</b>, base: planName(sub.base_plan ?? "free") })}</p>}
        <SwitchNotice sub={sub} onCancelSwitch={onCancelSwitch} busy={busy} planName={planName} />
        {sub.phase === "past_due" && sub.access_until && <p className="text-red-200">{t("A payment failed. Your bank or card will be retried; {plan} stays on until {date}.", { plan: sub.plan_name, date: formatDate(sub.access_until) })}</p>}
      </div>

      {sub.can_manage ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {sub.phase === "free" && sub.can_start_trial && trials.length > 1 && [...trials].sort((a, b) => Number(b.popular) - Number(a.popular)).map((p, i) => (
            <Button key={p.key} onClick={() => onTrial(p.key as PaidPlanKey)} disabled={busy} variant={i === 0 ? "default" : "outline"}
              className={cn("gap-1.5", i === 0 && "bg-mint-400 text-canvas hover:bg-mint-300")} data-testid={`billing-start-trial-${p.key}`}>
              {i === 0 && <Sparkles className="size-4" />} {p.trial_days === 30 ? t("Try {plan} free for 1 month", { plan: p.name }) : t("Try {plan} free", { plan: p.name })}
            </Button>
          ))}
          {sub.phase === "free" && sub.can_start_trial && trials.length <= 1 && trialPlan && (
            <Button onClick={() => onTrial(trialPlan.key as PaidPlanKey)} disabled={busy} className="gap-1.5 bg-mint-400 text-canvas hover:bg-mint-300" data-testid="billing-start-trial"><Sparkles className="size-4" /> {t("Start {n}-day free trial", { n: trialPlan.trial_days })}</Button>
          )}
          {sub.phase === "trial" && !autopayOn && trialPlan && (
            <Button onClick={() => onAutopay(trialPlan.key as PaidPlanKey)} disabled={busy || !canPayTrialPlan} className="gap-1.5 bg-mint-400 text-canvas hover:bg-mint-300" data-testid="billing-setup-autopay"><CreditCard className="size-4" /> {t("Set up autopay")}</Button>
          )}
          {cancellable && (confirmCancel ? (
            <span className="flex flex-wrap items-center gap-2 text-xs text-neutral-300" data-testid="billing-cancel-confirm">
              {sub.phase === "active" || sub.phase === "past_due"
                ? sub.access_until ? t("Cancel? You keep {plan} until {date}.", { plan: sub.plan_name, date: formatDate(sub.access_until) }) : t("Cancel? You keep {plan} until the period ends.", { plan: sub.plan_name })
                : t("Turn off autopay? Your trial continues; you'll move to Free when it ends.")}
              <Button variant="destructive" size="sm" disabled={busy} onClick={() => { setConfirmCancel(false); onCancel(); }} data-testid="billing-cancel-yes">{sub.phase === "active" || sub.phase === "past_due" ? t("Cancel plan") : t("Turn off autopay")}</Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(false)} data-testid="billing-cancel-no">{t("Keep it")}</Button>
            </span>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setConfirmCancel(true)} data-testid="billing-cancel">{sub.phase === "active" || sub.phase === "past_due" ? t("Cancel plan") : t("Turn off autopay")}</Button>
          ))}
          {sub.phase === "trial" && !autopayOn && !canPayTrialPlan && <p className="text-xs text-neutral-500" data-testid="billing-payments-off">{t("Online payments aren't switched on yet — your trial keeps running normally.")}</p>}
        </div>
      ) : (
        <p className="mt-4 text-xs text-neutral-500" data-testid="billing-owner-only">{t("Only the business owner can change the plan or payment settings.")}</p>
      )}
    </Panel>
  );
}

export function BillingPanel() {
  const { t } = useT();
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
    mutationFn: (plan: PaidPlanKey) => apiPost<SubscriptionOut>("/billing/trial", { plan }),
    onSuccess: (sub) => { applySub(sub); toast.success(t("{plan} trial started", { plan: sub.plan_name }), { description: t("Free until {date} — no card needed.", { date: sub.trial_ends_at ? formatDate(sub.trial_ends_at) : "" }) }); },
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
      if (!sub) { toast(t("Autopay setup closed"), { description: t("Nothing was charged. You can set it up any time.") }); return; }
      applySub(sub);
      toast.success(t("Autopay is on"), { description: sub.next_charge_at ? t("First charge on {date}.", { date: formatDate(sub.next_charge_at) }) : t("Your plan activates as soon as the payment is confirmed.") });
    },
    onError: (err) => toast.error(err instanceof Error && !("status" in err) ? t(err.message) : errorMessage(err)),
  });
  const cancelSwitch = useMutation({
    mutationFn: () => apiPost<SubscriptionOut>("/billing/change/cancel"),
    onSuccess: (sub) => { applySub(sub); toast.success(t("Plan change cancelled"), { description: t("Nothing more will be charged for it.") }); },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const cancel = useMutation({
    mutationFn: () => apiPost<SubscriptionOut>("/billing/cancel"),
    onSuccess: (sub) => { applySub(sub); toast.success(sub.phase === "cancelled" ? t("Plan cancelled") : t("Autopay turned off"), { description: t("You won't be charged again.") }); },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const catalog = catalogQuery.data;
  const sub = subQuery.data;
  if (!catalog || !sub) return <Panel testId="settings-billing"><p className="text-sm text-neutral-500">{catalogQuery.isError || subQuery.isError ? t("Couldn't load billing. Please refresh.") : t("Loading plans…")}</p></Panel>;
  const busy = startTrial.isPending || autopay.isPending || cancel.isPending || cancelSwitch.isPending;
  const planName = (key: string) => catalog.plans.find((p) => p.key === key)?.name ?? key;
  const trials = trialPlansOf(catalog);
  // While trialling, the card talks about the plan being tried; on Free, about the plan a trial would start.
  const trialPlan = catalog.plans.find((p) => p.key === (sub.trial_plan ?? catalog.trial_plan));

  return (
    <div className="flex flex-col gap-6" data-testid="settings-billing">
      <StatusCard sub={sub} trialPlan={trialPlan} trials={trials} offer={catalog.launch_offer} busy={busy} onTrial={(plan) => startTrial.mutate(plan)} onAutopay={(plan) => autopay.mutate(plan)} onCancel={() => cancel.mutate()}
        onCancelSwitch={() => cancelSwitch.mutate()} planName={planName} />
      <UsagePanel sub={sub} />

      <PlanPicker key={`${sub.plan}:${sub.phase}`} catalog={catalog} sub={sub} busy={busy} onStartTrial={(plan) => startTrial.mutate(plan)}
        onAutopay={(plan) => autopay.mutate(plan)} onChange={setChangeTo} />

      {sub.can_manage && sub.history.length > 0 && (
        <Panel testId="billing-history">
          <PanelTitle title={t("Billing activity")} sub={t("Most recent first")} />
          <ul className="divide-y divide-neutral-800/80 text-sm">
            {sub.history.map((h) => (
              <li key={`${h.at}-${h.event}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-neutral-200">{EVENT_LABEL[h.event] ? t(EVENT_LABEL[h.event]) : h.event}{h.detail ? <span className="text-neutral-500"> · {h.detail}</span> : null}</span>
                <span className="font-mono text-[11px] text-neutral-500">{formatDate(h.at)}</span>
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
