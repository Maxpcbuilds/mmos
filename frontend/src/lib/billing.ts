// Mirrors backend/models/billing.py — keep in sync by hand. Money is integer paise.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";
import { msg } from "./i18n";

export type PlanKey = "free" | "starter" | "professional" | "business";
export type PaidPlanKey = Exclude<PlanKey, "free">;
export interface PlanLimits { users: number; customers: number | null; invoices_per_month: number | null; ai_requests_per_month: number; whatsapp_per_month: number; }
export interface PlanOut {
  key: PlanKey; name: string; price_inr: number; price_paise: number; price_with_gst_paise: number; tagline: string; popular: boolean;
  limits: PlanLimits; included: string[]; coming_soon: string[]; trial_days: number;
}
export interface FeatureRow { key: string; label: string; values: Record<PlanKey, boolean | "soon">; }
/** The launch offer while it runs: a free month of these plans (never Business), until the end of `last_day` in India. */
export interface LaunchOffer { plans: PaidPlanKey[]; days: number; last_day: string; ends_at: string; ai_requests: number; }
export interface Catalog {
  plans: PlanOut[]; features: FeatureRow[]; gst_rate_pct: number; trial_plan: PlanKey; trial_days: number; currency: "INR"; whatsapp_available?: boolean;
  /** Plans that can start a free trial right now; their `trial_days` is above 0. */
  trial_plans?: PaidPlanKey[];
  /** AI requests a month during any free trial (a paid plan gets its full allowance). */
  trial_ai_requests?: number;
  launch_offer?: LaunchOffer | null;
}
export type Phase = "free" | "trial" | "trial_converting" | "activating" | "active" | "past_due" | "cancelled" | "complimentary";
export interface SubscriptionOut {
  plan: PlanKey; plan_name: string; phase: Phase; limits: PlanLimits; trial_plan: PlanKey | null; trial_ends_at: string | null;
  trial_days_left: number | null; trial_days_total?: number | null; trial_used: boolean; autopay_status: "pending" | "authorized" | "cancelled" | "failed" | null;
  autopay_plan: PaidPlanKey | null; next_charge_at: string | null; next_charge_paise: number | null; access_until: string | null;
  grace_until: string | null; cancel_at_period_end: boolean; can_manage: boolean; can_start_trial: boolean; trial_blocker: string | null;
  gateway: { configured: boolean; plans_available: PaidPlanKey[] }; history: { at: string; event: string; detail: string }[];
  features: Record<string, boolean>; usage: Record<UsageKey, UsageRow>; switch: SwitchOut | null; can_change_plan: boolean;
  base_plan?: PlanKey | null; base_phase?: string | null; comp_until?: string | null;
}
export type UsageKey = "users" | "customers" | "invoices_per_month" | "ai_requests_per_month";
export interface UsageRow { used: number; limit: number | null; }
export interface SwitchOut { plan: PaidPlanKey; kind: "upgrade" | "scheduled"; status: "pending" | "authorized" | "failed"; starts_at: string | null; }
export interface ChangePreview {
  plan: PaidPlanKey; plan_name: string; current_plan: PlanKey; blocker: string | null; kind: "upgrade" | "scheduled";
  charge_now_paise: number; refund_paise: number; starts_at: string | null; monthly_paise: number;
}
export interface BillParty { legal_name?: string | null; name?: string | null; trade_name?: string | null; gstin: string | null; address: string; state_code: string; state_name: string; email?: string; sac?: string | null; }
export interface BillSummary { id: string; kind: "invoice" | "credit_note"; tax_invoice: boolean; title: string; number: string; issue_date: string; plan_name: string | null; total_paise: number; original_number: string | null; }
export interface BillOut extends BillSummary {
  fy: string; issued_at: string; payment_id: string | null; refund_id: string | null; plan: PlanKey | null; period_start: string | null; period_end: string | null;
  description: string; sac: string | null; seller: BillParty; buyer: BillParty; taxable_paise: number; cgst_paise: number; sgst_paise: number; igst_paise: number;
  rate_pct: number; intra_state: boolean; amount_words: string;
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

/** What the current plan includes. `has(key)` is undefined while loading, so callers can wait instead of guessing. */
export function usePlanFeatures() {
  const sub = useSubscription().data;
  return { sub, has: (key: string): boolean | undefined => (sub ? sub.features[key] === true : undefined) };
}

/** The cheapest plan that includes a feature, from the public catalog ("Professional"). */
export function useRequiredPlanName(feature: string): string | undefined {
  const catalog = usePlans().data;
  if (!catalog) return undefined;
  const row = catalog.features.find((f) => f.key === feature);
  return catalog.plans.find((p) => row?.values[p.key] === true)?.name;
}

export function useBills(enabled: boolean) {
  const me = useMe().data;
  return useQuery({ queryKey: [...BILLING_KEY, "bills", me?.organization.id], queryFn: () => apiGet<BillSummary[]>("/billing/bills"), enabled: !!me && enabled });
}

export function useBill(id: string | undefined) {
  const me = useMe().data;
  return useQuery({ queryKey: [...BILLING_KEY, "bill", id, me?.organization.id], queryFn: () => apiGet<BillOut>(`/billing/bills/${id}`), enabled: !!me && !!id, retry: false });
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
    el.onerror = () => reject(new Error(msg("Couldn't load the payment window. Check your connection and try again.")));
    document.body.appendChild(el);
  });
}

/** Opens Razorpay Checkout for an autopay mandate. Resolves with the signed response, or null if the user closed it. */
export async function openRazorpayCheckout(checkout: CheckoutOut): Promise<RazorpayResponse | null> {
  await loadScript(checkout.script_url);
  const Razorpay = (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
  if (!Razorpay) throw new Error(msg("The payment window didn't load. Please try again."));
  return new Promise((resolve, reject) => {
    const rzp = new Razorpay({
      key: checkout.key_id,
      subscription_id: checkout.subscription_id,
      name: checkout.name,
      description: checkout.description,
      prefill: { name: checkout.prefill_name, email: checkout.prefill_email },
      theme: { color: "#3DDBAA" },
      handler: (response: RazorpayResponse) => resolve(response),
      modal: { ondismiss: () => resolve(null) },
    });
    rzp.on("payment.failed", (e) => reject(new Error(e.error?.description || msg("The payment authorisation failed."))));
    rzp.open();
  });
}

export const PHASE_LABEL: Record<Phase, string> = {
  free: msg("Free plan"), trial: msg("Free trial"), trial_converting: msg("Trial ended · first charge pending"), activating: msg("Activating"),
  active: msg("Active"), past_due: msg("Payment overdue"), cancelled: msg("Cancelled"), complimentary: msg("Complimentary"),
};

/** Plans with a free trial right now (Starter, or Starter and Professional during the launch offer). */
export const trialPlansOf = (catalog: Catalog | undefined): PlanOut[] => catalog?.plans.filter((p) => p.trial_days > 0) ?? [];

/** A trial plan's AI allowance during the free trial (lower than the paid plan's on Professional). */
export const trialAiRequests = (catalog: Catalog | undefined, plan: PlanOut): number =>
  Math.min(plan.limits.ai_requests_per_month, catalog?.trial_ai_requests || plan.limits.ai_requests_per_month);
