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

/** Confirm a switch between paid plans: shows exactly what is charged, refunded and when, then opens autopay for the new plan. */
export function ChangePlanDialog({ plan, currentName, onClose, runCheckout, onDone }: {
  plan: PaidPlanKey | null; currentName: string; onClose: () => void;
  runCheckout: (checkout: CheckoutOut) => Promise<CheckoutVerifyIn | null>; onDone: (sub: SubscriptionOut) => void;
}) {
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
      if (!sub) { toast("Plan change closed", { description: "Nothing was charged and your plan hasn't changed." }); onClose(); return; }
      onDone(sub);
      const p = preview.data;
      toast.success(p?.kind === "upgrade" ? `Upgrading to ${p.plan_name}` : `${p?.plan_name} is scheduled`, {
        description: p?.kind === "upgrade" ? "Your new plan switches on as soon as the payment is confirmed." : `It starts on ${p?.starts_at ? formatDate(p.starts_at) : "your next billing date"}.`,
      });
      onClose();
    },
    onError: (err) => toast.error(err instanceof Error && !("status" in err) ? err.message : errorMessage(err)),
  });
  const p = preview.data;

  return (
    <Dialog open={!!plan} onOpenChange={(open) => !open && !change.isPending && onClose()}>
      <DialogContent className="border-neutral-800 bg-sunken" data-testid="change-plan-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-neutral-50">
            {p?.kind === "upgrade" ? <ArrowUpRight className="size-4 text-emerald-300" /> : <ArrowDownRight className="size-4 text-mint-300" />}
            {p ? `${currentName} → ${p.plan_name}` : "Change plan"}
          </DialogTitle>
          <DialogDescription>Razorpay will ask you to approve autopay for the new plan. Your data and settings stay exactly as they are.</DialogDescription>
        </DialogHeader>
        {preview.isPending && <p className="flex items-center gap-2 text-sm text-neutral-400"><Loader2 className="size-4 animate-spin" /> Working out the details…</p>}
        {preview.isError && <p className="text-sm text-red-300">{errorMessage(preview.error)}</p>}
        {p?.blocker && <p className="rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-3 text-sm text-amber-100" data-testid="change-plan-blocker">{p.blocker}</p>}
        {p && !p.blocker && (
          <dl className="divide-y divide-neutral-800 rounded-xl border border-neutral-800 text-sm" data-testid="change-plan-terms">
            {p.kind === "upgrade" ? (
              <>
                <Row label="Pay now" value={formatINR(p.charge_now_paise)} strong testId="change-charge-now" />
                <Row label={`Refund for unused ${currentName} days`} value={p.refund_paise ? `about ${formatINR(p.refund_paise)}` : "—"} testId="change-refund" />
                <Row label="Then every month" value={`${formatINR(p.monthly_paise)} from today`} />
              </>
            ) : (
              <>
                <Row label="Pay now" value="Nothing" strong testId="change-charge-now" />
                <Row label={`${p.plan_name} starts`} value={p.starts_at ? formatDate(p.starts_at) : "next billing date"} testId="change-starts" />
                <Row label="Then every month" value={formatINR(p.monthly_paise)} />
              </>
            )}
          </dl>
        )}
        {p && !p.blocker && (
          <p className="text-xs leading-relaxed text-neutral-400" data-testid="change-plan-explainer">
            {p.kind === "upgrade"
              ? `${p.plan_name} switches on as soon as Razorpay confirms the payment. The unused part of your ${currentName} payment goes back to your original payment method within 5–7 working days, with a refund receipt.`
              : `You keep ${currentName} until ${p.starts_at ? formatDate(p.starts_at) : "your billing date"}; your ${currentName} autopay stops then and ${p.plan_name} begins. Razorpay may show a small refundable check while you approve the new autopay.`}
          </p>
        )}
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={onClose} disabled={change.isPending} data-testid="change-plan-cancel">Keep {currentName}</Button>
          <Button disabled={!p || !!p.blocker || change.isPending} onClick={() => change.mutate()} className="gap-1.5 bg-mint-400 text-canvas hover:bg-mint-300" data-testid="change-plan-confirm">
            {change.isPending && <Loader2 className="size-4 animate-spin" />}
            {p?.kind === "upgrade" ? `Upgrade & pay ${formatINR(p.charge_now_paise)}` : `Switch on ${p?.starts_at ? formatDate(p.starts_at) : "billing date"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value, strong, testId }: { label: string; value: string; strong?: boolean; testId?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
      <dt className="text-neutral-400">{label}</dt>
      <dd className={strong ? "font-mono font-semibold text-white" : "font-mono text-neutral-200"} data-testid={testId}>{value}</dd>
    </div>
  );
}
