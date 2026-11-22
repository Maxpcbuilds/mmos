import { useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatDate, formatINR, formatINR0 } from "@/lib/format";
import { sceneFailed } from "./support";
import type { PaidMoment } from "./paid-moment";
import type { PaidFace } from "./paid.js";

const money = (paise: number) => (paise % 100 ? formatINR(paise) : formatINR0(paise));
const plain = (paise: number) => (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function paidFace(m: PaidMoment): PaidFace {
  const inv = m.invoice;
  const balance = Math.max(0, inv.total_paise - inv.paid_paise);
  const shown = inv.lines.length > 3 ? inv.lines.slice(0, 2) : inv.lines;
  const lines = shown.map((l) => ({ text: l.qty === 1 ? l.description : `${l.description} × ${l.qty}`, amount: plain(l.taxable_paise) }));
  if (inv.lines.length > 3) {
    const rest = inv.lines.slice(2);
    lines.push({ text: `${rest.length} more items`, amount: plain(rest.reduce((sum, l) => sum + l.taxable_paise, 0)) });
  }
  const taxes = inv.igst_paise > 0 ? [{ text: "IGST", amount: plain(inv.igst_paise) }]
    : [inv.cgst_paise > 0 && { text: "CGST", amount: plain(inv.cgst_paise) }, inv.sgst_paise > 0 && { text: "SGST", amount: plain(inv.sgst_paise) }].filter((x): x is { text: string; amount: string } => !!x);
  return {
    business: m.business, gstin: inv.seller_gstin, number: inv.number, due: inv.due_date ? `Due ${formatDate(inv.due_date)}` : "",
    customer: inv.customer_name, lines, taxes, total: formatINR(inv.total_paise),
    headline: balance > 0 ? "PART PAYMENT RECEIVED" : "PAYMENT RECEIVED",
    amount: `${money(m.amountPaise)} paid`,
    meta: `By ${m.method} · ${formatDate(m.receivedOn)}`,
    ref: `${inv.number} · ${inv.customer_name}`,
    balance: balance > 0 ? `${money(balance)} still due` : undefined,
  };
}

function Scene({ moment }: { moment: PaidMoment }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const controller = new AbortController();
    let scene: { destroy(): void } | null = null;
    void (async () => {
      try {
        const { createPaid } = await import("./paid.js");
        if (controller.signal.aborted) return;
        scene = await createPaid({ host, face: paidFace(moment), signal: controller.signal });
        setState("ready");
      } catch (error) {
        if (sceneFailed(error) && !controller.signal.aborted) setState("failed");
      }
    })();
    return () => { controller.abort(); scene?.destroy(); };
  }, [moment]);

  if (state === "failed") {
    return (
      <div className="grid h-40 place-items-center rounded-xl bg-brand-50/60" data-testid="paid-scene-fallback">
        <CheckCircle2 className="size-14 text-brand-700" />
      </div>
    );
  }
  return (
    <div ref={hostRef} className="relative h-[300px] overflow-hidden rounded-xl bg-[#F1F6F6] sm:h-[340px]" data-testid="paid-scene" data-state={state} aria-hidden="true">
      {state === "loading" && <span className="absolute inset-0 m-auto h-[70%] w-[40%] animate-pulse rounded-2xl bg-neutral-900/[0.04]" />}
    </div>
  );
}

/** "Payment received": the invoice turns over to paid and one 3D rupee rises. Closes with Done, Esc or a click outside. */
export function PaidCelebration({ moment, onClose }: { moment: PaidMoment | null; onClose: () => void }) {
  const balance = moment ? Math.max(0, moment.invoice.total_paise - moment.invoice.paid_paise) : 0;
  return (
    <Dialog open={!!moment} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-0 overflow-hidden border-neutral-200 bg-sunken p-0 sm:max-w-md" showCloseButton={false} data-testid="paid-celebration">
        {moment && (
          <>
            <Scene moment={moment} />
            <div className="flex flex-col gap-1.5 p-5 text-center">
              <DialogTitle className="text-2xl font-semibold tabular-nums text-neutral-950" data-testid="paid-celebration-title">{money(moment.amountPaise)} received</DialogTitle>
              <DialogDescription className="text-sm text-neutral-600">
                {moment.invoice.number} from {moment.invoice.customer_name}{" "}
                {balance > 0 ? <>· <span className="text-amber-700">{money(balance)} still due</span></> : "is now paid in full."}
              </DialogDescription>
              <Button autoFocus onClick={onClose} className="mt-4 h-11 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="paid-celebration-done">Done</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
