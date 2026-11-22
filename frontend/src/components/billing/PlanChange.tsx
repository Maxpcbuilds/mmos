import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiGet, apiPost } from "@/lib/api";
import { errorMessage } from "@/lib/auth";
import { BILLING_KEY } from "@/lib/billing";
import type { ChangePreview, CheckoutOut, CheckoutVerifyIn, PaidPlanKey, SubscriptionOut } from "@/lib/billing";
import { formatDate, formatINR } from "@/lib/format";
import { useT } from "@/lib/i18n";

/** Confirm a switch between paid plans: shows exactly what is charged, refunded and when, then opens autopay for the new plan. */
export function ChangePlanDialog({ plan, currentName, onClose, runCheckout, onDone }: {
  plan: PaidPlanKey | null; currentName: string; onClose: () => void;
  runCheckout: (checkout: CheckoutOut) => Promise<CheckoutVerifyIn | null>; onDone: (sub: SubscriptionOut) => void;
}) {
  const { t } = useT();
  const preview = useQuery({
    queryKey: [...BILLING_KEY, "change-preview", plan],
    queryFn: () => apiGet<ChangePreview>(`/billing/change/preview?plan_key=${plan}`),
    enabled: !!plan, staleTime: 0, gcTime: 0,
  });
  const change = useMutation({
    mutationFn: async () => {
      const checkout = await apiPost<CheckoutOut>("/billing/change", { plan });
      const response = await runCheckout(checkout);
      if (!response) return null;
      return apiPost<SubscriptionOut>("/billing/change/verify", response);
    },
    onSuccess: (sub) => {
      if (!sub) { toast(t("Plan change closed"), { description: t("Nothing was charged and your plan hasn't changed.") }); onClose(); return; }
      onDone(sub);
      const p = preview.data;
      toast.success(p?.kind === "upgrade" ? t("Upgrading to {plan}", { plan: p.plan_name }) : t("{plan} is scheduled", { plan: p?.plan_name ?? "" }), {
        description: p?.kind === "upgrade" ? t("Your new plan switches on as soon as the payment is confirmed.") : p?.starts_at ? t("It starts on {date}.", { date: formatDate(p.starts_at) }) : t("It starts on your next billing date."),
      });
      onClose();
    },
    onError: (err) => toast.error(err instanceof Error && !("status" in err) ? t(err.message) : errorMessage(err)),
  });
  const p = preview.data;

  return (
    <Dialog open={!!plan} onOpenChange={(open) => !open && !change.isPending && onClose()}>
      <DialogContent className="border-neutral-200 bg-sunken" data-testid="change-plan-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-neutral-950">
            {p?.kind === "upgrade" ? <ArrowUpRight className="size-4 text-emerald-700" /> : <ArrowDownRight className="size-4 text-brand-700" />}
            {p ? `${currentName} → ${p.plan_name}` : t("Change plan")}
          </DialogTitle>
          <DialogDescription>{t("Razorpay will ask you to approve autopay for the new plan. Your data and settings stay exactly as they are.")}</DialogDescription>
        </DialogHeader>
        {preview.isPending && <p className="flex items-center gap-2 text-sm text-neutral-600"><Loader2 className="size-4 animate-spin" /> {t("Working out the details…")}</p>}
        {preview.isError && <p className="text-sm text-red-700">{errorMessage(preview.error)}</p>}
        {p?.blocker && <p className="rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-3 text-sm text-amber-900" data-testid="change-plan-blocker">{t(p.blocker)}</p>}
        {p && !p.blocker && (
          <dl className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 text-sm" data-testid="change-plan-terms">
            {p.kind === "upgrade" ? (
              <>
                <Row label={t("Pay now")} value={formatINR(p.charge_now_paise)} strong testId="change-charge-now" />
                <Row label={t("Refund for unused {plan} days", { plan: currentName })} value={p.refund_paise ? t("about {amount}", { amount: formatINR(p.refund_paise) }) : "—"} testId="change-refund" />
                <Row label={t("Then every month")} value={t("{amount} from today", { amount: formatINR(p.monthly_paise) })} />
              </>
            ) : (
              <>
                <Row label={t("Pay now")} value={t("Nothing")} strong testId="change-charge-now" />
                <Row label={t("{plan} starts", { plan: p.plan_name })} value={p.starts_at ? formatDate(p.starts_at) : t("next billing date")} testId="change-starts" />
                <Row label={t("Then every month")} value={formatINR(p.monthly_paise)} />
              </>
            )}
          </dl>
        )}
        {p && !p.blocker && (
          <p className="text-xs leading-relaxed text-neutral-600" data-testid="change-plan-explainer">
            {p.kind === "upgrade"
              ? t("{plan} switches on as soon as Razorpay confirms the payment. The unused part of your {current} payment goes back to your original payment method within 5–7 working days, with a refund receipt.", { plan: p.plan_name, current: currentName })
              : t("You keep {current} until {date}; your {current} autopay stops then and {plan} begins. Razorpay may show a small refundable check while you approve the new autopay.", { current: currentName, date: p.starts_at ? formatDate(p.starts_at) : t("your billing date"), plan: p.plan_name })}
          </p>
        )}
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={onClose} disabled={change.isPending} data-testid="change-plan-cancel">{t("Keep {plan}", { plan: currentName })}</Button>
          <Button disabled={!p || !!p.blocker || change.isPending} onClick={() => change.mutate()} className="gap-1.5 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="change-plan-confirm">
            {change.isPending && <Loader2 className="size-4 animate-spin" />}
            {p?.kind === "upgrade" ? t("Upgrade & pay {amount}", { amount: formatINR(p.charge_now_paise) }) : t("Switch on {date}", { date: p?.starts_at ? formatDate(p.starts_at) : t("billing date") })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value, strong, testId }: { label: string; value: string; strong?: boolean; testId?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
      <dt className="text-neutral-600">{label}</dt>
      <dd className={strong ? "tabular-nums font-semibold text-neutral-900" : "tabular-nums text-neutral-800"} data-testid={testId}>{value}</dd>
    </div>
  );
}
