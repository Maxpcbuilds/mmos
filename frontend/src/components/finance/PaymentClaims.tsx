import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Clock, HandCoins, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelTitle } from "@/components/common";
import { apiPost } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { FINANCE_KEY } from "@/lib/finance";
import type { InvoiceOut } from "@/lib/finance";
import { formatDate, formatINR, timeAgo } from "@/lib/format";
import { CLAIM_METHOD_LABEL, usePaymentClaims, usePaymentsKey } from "@/lib/payments";
import type { PaymentClaimOut } from "@/lib/payments";
import { cn } from "@/lib/utils";
import { PaidCelebration } from "@/components/motion/PaidCelebration";
import { celebratesPayments, preloadPaidScene } from "@/components/motion/paid-moment";
import type { PaidMoment } from "@/components/motion/paid-moment";

/** Customers' "I've paid" messages. Confirming books the payment; nothing is booked until someone confirms. */
export function PaymentClaims() {
  const claims = usePaymentClaims();
  const qc = useQueryClient();
  const scope = usePaymentsKey();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [paid, setPaid] = useState<PaidMoment | null>(null);
  const business = useMe().data?.organization.name ?? "";
  const refresh = () => { qc.invalidateQueries({ queryKey: scope }); qc.invalidateQueries({ queryKey: FINANCE_KEY }); };
  const confirm = useMutation({
    mutationFn: (claim: PaymentClaimOut) => apiPost<InvoiceOut>(`/finance/payment-claims/${claim.id}/confirm`, {}),
    onSuccess: (invoice, claim) => {
      refresh();
      if (celebratesPayments()) setPaid({ invoice, amountPaise: claim.amount_paise, method: CLAIM_METHOD_LABEL[claim.method], receivedOn: claim.paid_on, business });
      else toast.success("Payment confirmed and recorded", { description: `${invoice.number} is now ${invoice.status}` });
    },
    onError: (err) => { refresh(); toast.error(errorMessage(err)); },
  });
  const reject = useMutation({
    mutationFn: ({ id, why }: { id: string; why: string }) => apiPost<void>(`/finance/payment-claims/${id}/reject`, { reason: why }),
    onSuccess: () => { refresh(); setRejecting(null); setReason(""); toast("Marked as not received"); },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const rows = claims.data ?? [];
  const pending = rows.filter((c) => c.status === "pending");
  const done = rows.filter((c) => c.status !== "pending").slice(0, 10);
  // Payments are waiting: fetch the "payment received" scene in the background so confirming one plays it at once.
  const waiting = pending.length > 0;
  useEffect(() => { if (waiting) preloadPaidScene(); }, [waiting]);

  return (
    <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
      <Panel className="p-0" testId="payment-claims">
        <div className="border-b border-neutral-200 p-4"><PanelTitle title="Payments to confirm" sub="Customers who said they paid by UPI, bank transfer or cash. Check your bank, then confirm." /></div>
        {claims.isPending ? <p className="p-8 text-center text-sm text-neutral-500">Loading…</p> : pending.length === 0 ? (
          <p className="p-8 text-center text-sm text-neutral-500" data-testid="payment-claims-empty">Nothing to confirm. When a customer taps “I've paid” on their payment page, it shows up here.</p>
        ) : (
          <div className="divide-y divide-neutral-200/80">
            {pending.map((c) => (
              <div key={c.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center" data-testid={`claim-${c.id}`}>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-neutral-900">{c.customer_name} <span className="tabular-nums text-xs text-neutral-500">· {c.number}</span></p>
                  <p className="text-xs text-neutral-600">
                    <b className="tabular-nums text-neutral-900">{formatINR(c.amount_paise)}</b> by {CLAIM_METHOD_LABEL[c.method]} on {formatDate(c.paid_on)}
                    {c.reference && <> · ref <span className="tabular-nums text-neutral-700">{c.reference}</span></>}
                    {c.invoice_balance_paise != null && <> · balance {formatINR(c.invoice_balance_paise)}</>}
                  </p>
                  {c.note && <p className="mt-0.5 break-words text-xs text-neutral-500">“{c.note}”</p>}
                  <p className="text-xs text-neutral-500">{timeAgo(c.created_at)}</p>
                </div>
                {rejecting === c.id ? (
                  <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); reject.mutate({ id: c.id, why: reason.trim() }); }}>
                    <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Reason (optional)" className="h-8 min-w-0 flex-1 basis-40 rounded-md border border-neutral-200 bg-canvas px-2 text-xs text-neutral-800" data-testid={`claim-reject-reason-${c.id}`} />
                    <Button size="sm" variant="outline" type="submit" disabled={reject.isPending} data-testid={`claim-reject-confirm-${c.id}`}>Not received</Button>
                    <Button size="sm" variant="ghost" type="button" onClick={() => setRejecting(null)}>Back</Button>
                  </form>
                ) : (
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" disabled={confirm.isPending} onClick={() => confirm.mutate(c)} className="gap-1.5 bg-emerald-600 text-on-fill hover:bg-emerald-700" data-testid={`claim-confirm-${c.id}`}><CheckCircle2 className="size-3.5" /> Received</Button>
                    <Button size="sm" variant="outline" onClick={() => setRejecting(c.id)} data-testid={`claim-reject-${c.id}`}>Not received</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>
      <Panel testId="payment-claims-history">
        <PanelTitle title="Recently handled" />
        {done.length === 0 ? <p className="text-sm text-neutral-500">No confirmed or rejected payments yet.</p> : (
          <ul className="flex flex-col gap-2 text-xs">
            {done.map((c) => (
              <li key={c.id} className="flex items-start gap-2">
                {c.status === "confirmed" ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-700" /> : <XCircle className="mt-0.5 size-3.5 shrink-0 text-neutral-500" />}
                <span className={cn("min-w-0", c.status === "rejected" ? "text-neutral-500" : "text-neutral-700")}>
                  {c.customer_name} · {formatINR(c.amount_paise)} · {c.status === "confirmed" ? "recorded" : `not received${c.reason ? ` (${c.reason})` : ""}`}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 flex gap-2 text-xs text-neutral-500"><HandCoins className="mt-0.5 size-3.5 shrink-0" />Online payments made with “Pay now” never appear here: they're recorded automatically.</p>
        <p className="mt-2 flex gap-2 text-xs text-neutral-500"><Clock className="mt-0.5 size-3.5 shrink-0" />Only owners, admins and accountants see and confirm these.</p>
      </Panel>
      <PaidCelebration moment={paid} onClose={() => setPaid(null)} />
    </div>
  );
}
