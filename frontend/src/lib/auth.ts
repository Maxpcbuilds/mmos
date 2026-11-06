// Mirrors backend/models/auth.py — keep in sync by hand.
import { useQuery } from "@tanstack/react-query";
import { ApiError, apiGet } from "./api";

export interface UserOut {
  id: string;
  name: string;
  email: string;
  role: "owner";
  org_id: string;
  email_verified: boolean;
}

export interface AuditEvent {
  id: string;
  action: string;
  detail: string;
  at: string;
}

export interface Organization {
  id: string;
  name: string;
  legal_name: string;
  gstin: string | null;
  pan: string;
  state_code: string;
  city: string;
  address: string;
  business_type: string;
  plan: string;
  fy_label: string;
  created_at: string;
}

export interface MeOut {
  user: UserOut;
  organization: Organization;
  today: string; // server-anchored YYYY-MM-DD (Asia/Kolkata)
}

export interface MessageOut {
  message: string;
}

export interface RegisterIn {
  business_name: string;
  owner_name: string;
  email: string;
  business_type: string;
  gstin: string | null;
  password: string;
  plan: "free" | "starter" | "professional" | "business";
}

export interface OrgUpdate {
  name: string;
  legal_name: string;
  gstin: string | null;
  pan: string;
  state_code: string;
  city: string;
  address: string;
  business_type: string;
}

export interface SessionOut {
  me: MeOut | null;
}

export const ME_KEY = ["auth", "me"] as const;

/** Current session: `data` is the signed-in MeOut, or null when signed out. */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async () => (await apiGet<SessionOut>("/auth/session")).me,
    retry: false,
    staleTime: 60_000,
  });
}

/** Turn any API failure into one human sentence (FastAPI 422 bodies included). */
export function errorMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  if (err instanceof ApiError) {
    const body = err.body as { detail?: unknown } | null;
    const d = body?.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d) && d.length) {
      const first = d[0] as { msg?: string };
      if (first.msg) return first.msg.replace(/^Value error, /, "");
    }
    if (err.status === 429) return "Too many attempts. Please wait a few minutes.";
  }
  return fallback;
}
