// Mirrors backend/models/auth.py — keep in sync by hand.
import { useQuery } from "@tanstack/react-query";
import { ApiError, apiGet } from "./api";
import { msg, t } from "./i18n";
import type { Lang } from "./i18n";

export interface UserOut {
  id: string;
  name: string;
  email: string;
  role: Role;
  org_id: string;
  email_verified: boolean;
  language?: Lang | null; // null until the user picks one (then English is used)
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
  currency: "INR";
  timezone: string;
  fy_label: string; suspended?: boolean; suspended_message?: string;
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
  accept_terms: boolean; // recorded with the policy version (DPDP Act consent)
  language?: Lang; // the language picked on the sign-up page
  captcha?: string; // Cloudflare Turnstile token when the bot check is on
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

export type Role = "owner" | "admin" | "staff" | "accountant";
/** Role names for display; translate with t(ROLE_LABEL[role]). */
export const ROLE_LABEL: Record<Role, string> = { owner: msg("Owner"), admin: msg("Admin"), staff: msg("Staff"), accountant: msg("Accountant") };
export interface LoginIn { email: string; password: string }
export interface ForgotIn { email: string }
export interface TokenIn { token: string }
export interface ResetIn extends TokenIn { password: string }
export interface CsrfOut { token: string }
export interface RootOut { message: string; version: string }

/** Login answer when two-step sign-in is on: the password was right, now send the code to /auth/login/mfa. */
export interface MfaChallengeOut { mfa_required: true }
export type LoginOut = MeOut | MfaChallengeOut;
export const isMfaChallenge = (out: LoginOut): out is MfaChallengeOut => "mfa_required" in out;
/** An authenticator code or a recovery code (exactly one). */
export interface MfaCodeIn { code?: string; recovery_code?: string }
export interface MfaStatusOut { enabled: boolean; enabled_at: string | null; recovery_codes_left: number }
export interface MfaSetupOut { secret: string; otpauth_uri: string }
export interface MfaCodesOut { recovery_codes: string[]; status: MfaStatusOut }
export const MFA_KEY = ["auth", "mfa"] as const;

export const ME_KEY = ["auth", "me"] as const;

/** Current session: `data` is the signed-in MeOut, or null when signed out. */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async () => (await apiGet<SessionOut>("/auth/session")).me,
    retry: false,
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}

/** Turn any API failure into one human sentence (FastAPI 422 bodies included), in the language on screen.
 *  Server messages are English; the common ones are listed in src/locales/server.ts so they are translated too. */
export function errorMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  if (err instanceof ApiError) {
    const body = err.body as { detail?: unknown } | null;
    const d = body?.detail;
    if (typeof d === "string") return t(d);
    if (Array.isArray(d) && d.length) {
      const first = d[0] as { msg?: string };
      if (first.msg) return t(first.msg.replace(/^Value error, /, ""));
    }
    if (err.status === 429) return t("Too many attempts. Please wait a few minutes.");
  }
  return t(fallback);
}
