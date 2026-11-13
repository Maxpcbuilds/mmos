// Mirrors backend/models/billing.py — keep in sync by hand. Money is integer paise.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";

export type PlanKey = "free" | "starter" | "professional" | "business";
export type PaidPlanKey = Exclude<PlanKey, "free">;
export interface PlanLimits { users: number; customers: number | null; invoices_per_month: number | null; ai_requests_per_month: number; }
export interface PlanOut {
  key: PlanKey; name: string; price_inr: number; price_paise: number; price_with_gst_paise: number; tagline: string; popular: boolean;
  limits: PlanLimits; included: string[]; coming_soon: string[]; trial_days: number;
}
export interface FeatureRow { key: string; label: string; values: Record<PlanKey, boolean | "soon">; }
export interface Catalog { plans: PlanOut[]; features: FeatureRow[]; gst_rate_pct: number; trial_plan: PlanKey; trial_days: number; currency: "INR"; }
export type Phase = "free" | "trial" | "trial_converting" | "activating" | "active" | "past_due" | "cancelled";
export interface SubscriptionOut {
  plan: PlanKey; plan_name: string; phase: Phase; limits: PlanLimits; trial_plan: PlanKey | null; trial_ends_at: string | null;
  trial_days_left: number | null; trial_used: boolean; autopay_status: "pending" | "authorized" | "cancelled" | "failed" | null;
  autopay_plan: PaidPlanKey | null; next_charge_at: string | null; next_charge_paise: number | null; access_until: string | null;
  grace_until: string | null; cancel_at_period_end: boolean; can_manage: boolean; can_start_trial: boolean; trial_blocker: string | null;
  gateway: { configured: boolean; plans_available: PaidPlanKey[] }; history: { at: string; event: string; detail: string }[];
}
export interface CheckoutOut {
  mode: "razorpay" | "simulated"; key_id: string; subscription_id: string; script_url: string; name: string; description: string;
  prefill_name: string; prefill_email: string; first_charge_at: string | null; amount_paise: number;
}
export interface CheckoutVerifyIn { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string; }

export const BILLING_KEY = ["billing"] as const;

/** Public plan catalog — the same offer on Landing, Register and Settings. */
export function usePlans() {
  return useQuery({ queryKey: [...BILLING_KEY, "plans"], queryFn: () => apiGet<Catalog>("/billing/plans"), staleTime: 10 * 60_000 });
}

export function useSubscription() {
  const me = useMe().data;
  return useQuery({
    queryKey: [...BILLING_KEY, "subscription", me?.user.id, me?.organization.id],
    queryFn: () => apiGet<SubscriptionOut>("/billing/subscription"),
    enabled: !!me,
    refetchInterval: 5 * 60_000,
  });
}

type RazorpayResponse = { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string };
type RazorpayInstance = { open: () => void; on: (event: string, cb: (e: { error?: { description?: string } }) => void) => void };
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

export function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const el = document.createElement("script");
    el.src = src;
    el.async = true;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("Couldn't load the payment window. Check your connection and try again."));
    document.body.appendChild(el);
  });
}

/** Opens Razorpay Checkout for an autopay mandate. Resolves with the signed response, or null if the user closed it. */
export async function openRazorpayCheckout(checkout: CheckoutOut): Promise<RazorpayResponse | null> {
  await loadScript(checkout.script_url);
  const Razorpay = (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
  if (!Razorpay) throw new Error("The payment window didn't load. Please try again.");
  return new Promise((resolve, reject) => {
    const rzp = new Razorpay({
      key: checkout.key_id,
      subscription_id: checkout.subscription_id,
      name: checkout.name,
      description: checkout.description,
      prefill: { name: checkout.prefill_name, email: checkout.prefill_email },
      theme: { color: "#38BDF8" },
      handler: (response: RazorpayResponse) => resolve(response),
      modal: { ondismiss: () => resolve(null) },
    });
    rzp.on("payment.failed", (e) => reject(new Error(e.error?.description || "The payment authorisation failed.")));
    rzp.open();
  });
}

export const PHASE_LABEL: Record<Phase, string> = {
  free: "Free plan", trial: "Free trial", trial_converting: "Trial ended · first charge pending", activating: "Activating",
  active: "Active", past_due: "Payment overdue", cancelled: "Cancelled",
};
