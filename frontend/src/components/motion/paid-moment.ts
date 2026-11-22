// What the "payment received" moment needs, and when it plays. Nothing here imports three.js.
import type { InvoiceOut } from "@/lib/finance";
import { sceneAllowedHere } from "./support";

/** A payment that was just recorded, with the invoice as it is now. */
export interface PaidMoment {
  invoice: InvoiceOut;
  amountPaise: number;
  /** "UPI", "Bank transfer", … */
  method: string;
  receivedOn: string;
  business: string;
}

/** Whether recording a payment plays the 3D moment; when not, callers show their usual toast. */
export const celebratesPayments = sceneAllowedHere;

/** Fetch the scene while the person is still typing the amount, so it plays the instant the payment saves. */
export function preloadPaidScene(): void {
  if (sceneAllowedHere()) void import("./paid.js").catch(() => undefined);
}
