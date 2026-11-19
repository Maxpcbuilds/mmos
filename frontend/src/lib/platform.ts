import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";

export interface PlatformStatus {
  announcement: { active: boolean; text: string; tone: "info" | "warning" } | null;
  signups_open: boolean;
  /** Set when the sign-up bot check (Cloudflare Turnstile) is on. */
  turnstile_site_key?: string | null;
}

/** Public: the banner MAXIMUMOS shows everyone, and whether new sign-ups are open (set in the admin console). */
export function usePlatformStatus() {
  return useQuery({ queryKey: ["platform-status"], queryFn: () => apiGet<PlatformStatus>("/platform/status"), staleTime: 60_000, refetchInterval: 5 * 60_000 });
}

export interface LegalDetails {
  brand: string; legal_name: string; address: string; city: string; contact_email: string; support_hours: string; phone: string;
  grievance_officer: string; grievance_email: string; gstin: string; ai_billing: "free" | "paid"; version: string; effective_date: string;
  missing: string[]; complete: boolean;
}

/** Public: who runs MAXIMUMOS, for the Privacy, Terms, Refunds and Contact pages (backend/lib/legal.py). */
export function useLegalDetails() {
  return useQuery({ queryKey: ["platform-legal"], queryFn: () => apiGet<LegalDetails>("/platform/legal"), staleTime: 10 * 60_000 });
}
