// Getting paid: payment settings (UPI / bank / online), customer "I've paid" claims and the public payment page.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";

export type OnlineStatus = "not_started" | "requested" | "needs_clarification" | "under_review" | "activated" | "suspended" | "failed";
export interface OnlineOut {
  available: boolean; mode: "razorpay" | "simulated" | null; entitled: boolean; required_plan: string; status: OnlineStatus;
  account_masked: string; legal_business_name: string | null; requested_at: string | null; activated_at: string | null; error: string | null;
}
export interface PaymentSettingsIn {
  upi_id: string; payee_name: string; show_bank: boolean; bank_account_name: string; bank_account_number: string; bank_ifsc: string; bank_name: string;
}
export interface PaymentSettingsOut extends PaymentSettingsIn { can_edit: boolean; can_manage_online: boolean; online: OnlineOut; }
export type RouteBusinessType = "individual" | "proprietorship" | "partnership" | "private_limited" | "public_limited" | "llp";
export interface OnlineSignupIn {
  legal_business_name: string; business_type: RouteBusinessType; pan: string; gstin: string | null; contact_name: string; email: string; phone: string;
  street: string; city: string; state_code: string; postal_code: string; account_number: string; ifsc: string; beneficiary_name: string; accept_terms: boolean;
}

export type ClaimMethod = "upi" | "bank_transfer" | "cash";
export interface PaymentClaimOut {
  id: string; invoice_id: string; number: string; customer_name: string; amount_paise: number; method: ClaimMethod; reference: string; paid_on: string;
  note: string; status: "pending" | "confirmed" | "rejected"; created_at: string; decided_at: string | null; reason: string | null; invoice_balance_paise: number | null;
}

export interface PayLine { description: string; qty: number; amount_paise: number; }
export interface PayPageOut {
  business: { name: string; city: string; gstin: string | null };
  invoice: { number: string; customer_name: string; issue_date: string; due_date: string; status: string; total_paise: number; paid_paise: number; balance_paise: number; lines: PayLine[]; last_paid_on: string | null };
  upi: { vpa: string; payee_name: string; link: string } | null;
  bank: { account_name: string; account_number: string; ifsc: string; bank_name: string } | null;
  online: boolean; online_mode: "razorpay" | "simulated" | null; claim_pending: boolean; claim_amount_paise: number | null; how_to_pay_missing: boolean;
}
export interface ClaimIn { method: ClaimMethod; amount_paise: number; paid_on: string; reference: string; note: string; }
export interface OrderOut { mode: "razorpay" | "simulated"; key_id: string; order_id: string; amount_paise: number; business_name: string; description: string; script_url: string; }
export interface OrderVerifyIn { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string; }
export interface OrderVerifyOut { status: "paid" | "processing"; message: string; }

export const CLAIM_METHOD_LABEL: Record<ClaimMethod, string> = { upi: "UPI", bank_transfer: "Bank transfer", cash: "Cash" };
export const ONLINE_STATUS_LABEL: Record<OnlineStatus, string> = {
  not_started: "Not set up", requested: "Requested — Razorpay is checking your details", needs_clarification: "Razorpay needs more information",
  under_review: "Being verified by Razorpay (usually 1–3 working days)", activated: "Active", suspended: "Suspended by Razorpay", failed: "Could not be set up",
};

export function usePaymentsKey() {
  const me = useMe().data;
  return ["payments", me?.user.id, me?.organization.id] as const;
}

export function usePaymentSettings(enabled = true) {
  const key = usePaymentsKey();
  return useQuery({ queryKey: [...key, "settings"], queryFn: () => apiGet<PaymentSettingsOut>("/payments/settings"), enabled: enabled && !!key[2] });
}

export function usePaymentClaims(enabled = true) {
  const key = usePaymentsKey();
  return useQuery({ queryKey: [...key, "claims"], queryFn: () => apiGet<PaymentClaimOut[]>("/finance/payment-claims"), enabled: enabled && !!key[2], refetchInterval: 60_000 });
}

type RazorpayCtor = new (options: Record<string, unknown>) => { open: () => void; on: (event: string, cb: (e: { error?: { description?: string } }) => void) => void };

/** Razorpay Checkout for one invoice order. Resolves with the signed response, or null if the customer closed it. */
export async function openInvoiceCheckout(order: OrderOut): Promise<OrderVerifyIn | null> {
  const { loadScript } = await import("./billing");
  await loadScript(order.script_url);
  const Razorpay = (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
  if (!Razorpay) throw new Error("The payment window didn't load. Please try again.");
  return new Promise((resolve, reject) => {
    const rzp = new Razorpay({
      key: order.key_id, order_id: order.order_id, amount: order.amount_paise, currency: "INR", name: order.business_name, description: order.description,
      theme: { color: "#38BDF8" },
      handler: (response: OrderVerifyIn) => resolve(response),
      modal: { ondismiss: () => resolve(null) },
    });
    rzp.on("payment.failed", (e) => reject(new Error(e.error?.description || "The payment didn't go through. No money was taken, or it will be refunded automatically.")));
    rzp.open();
  });
}
