/** What the invoice and its "paid" side show, already formatted. */
export interface PaidFace {
  business: string;
  gstin: string | null;
  number: string;
  /** Due-date pill on the invoice ("Due 25 Nov"); empty for none. */
  due: string;
  customer: string;
  lines: { text: string; amount: string }[];
  taxes: { text: string; amount: string }[];
  total: string;
  /** "PAYMENT RECEIVED" */
  headline: string;
  /** "₹18,480 paid" */
  amount: string;
  /** "By UPI · 18 Nov 2026" */
  meta: string;
  /** "INV-0142 · Anand Stores" */
  ref: string;
  /** "₹5,000 still due", for a part payment. */
  balance?: string;
}

export interface PaidScene {
  replay(): void;
  destroy(): void;
}

export function createPaid(opts: { host: HTMLElement; face: PaidFace; reduce?: boolean; signal?: AbortSignal }): Promise<PaidScene>;
