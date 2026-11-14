// Admin console API client. Talks ONLY to /api/admin (its own cookie, session and CSRF binding — see
// backend/lib/admin_auth.py). Mirrors backend/models/admin.py by hand.
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "./api";

const BASE = "/api/admin";

// Fetched once and reused (see lib/api.ts): a refused token gets a 403 before any work is done, and the
// request is retried once with a fresh one.
let adminToken: string | null = null;

async function adminCsrf(): Promise<string> {
  if (adminToken) return adminToken;
  const res = await fetch(`${BASE}/auth/csrf`, { credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  adminToken = (await res.json()).token as string;
  return adminToken;
}

async function adminRequest<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = body === undefined ? {} : { "Content-Type": "application/json" };
  const write = !["GET", "HEAD", "OPTIONS"].includes(method);
  if (write) headers["X-CSRF-Token"] = await adminCsrf();
  const res = await fetch(`${BASE}${path}`, { method, headers, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    const detail = (errBody as { detail?: unknown } | null)?.detail;
    if (write && !retried && res.status === 403 && typeof detail === "string" && detail.startsWith("Security token")) {
      adminToken = null;
      return adminRequest<T>(method, path, body, true);
    }
    const onConsole = window.location.pathname.startsWith("/admin") && !window.location.pathname.startsWith("/admin/login");
    if (res.status === 401 && onConsole && !path.startsWith("/auth/")) window.location.replace("/admin/login?expired=1");
    throw new ApiError(res.status, errBody);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const adminGet = <T>(path: string) => adminRequest<T>("GET", path);
export const adminPost = <T>(path: string, body?: unknown) => adminRequest<T>("POST", path, body ?? null);
export const adminPut = <T>(path: string, body?: unknown) => adminRequest<T>("PUT", path, body ?? null);
export const adminPatch = <T>(path: string, body?: unknown) => adminRequest<T>("PATCH", path, body ?? null);

export type AdminRole = "super_admin" | "support" | "billing";
export const ROLE_LABEL: Record<AdminRole, string> = { super_admin: "Super admin", support: "Support", billing: "Billing" };
export interface AdminMe { user_id: string; email: string; name: string; role: AdminRole; role_label: string; expires_at: string; recovery_codes_left: number; }
export interface AdminLoginOut { step: "enroll" | "verify"; secret?: string | null; otpauth_uri?: string | null; }
export interface AdminMfaOut { admin: AdminMe; recovery_codes: string[] | null; }

export interface OrgRow { id: string; name: string; plan: string; phase: string; created_at: string; members: number; owner_name: string; owner_email: string; suspended: boolean; business_type: string; }
export interface OrgDetail {
  id: string; name: string; legal_name: string; gstin: string | null; state_code: string; city: string; business_type: string; created_at: string;
  suspension: { at: string; by: string; reason: string; message: string } | null;
  subscription: Record<string, unknown> & { plan: string; plan_name: string; phase: string; base_phase: string; trial_ends_at: string | null; access_until: string | null;
    comp_until: string | null; autopay: { status: string; plan: string } | null; history: { at: string; event: string; detail: string }[] };
  usage: Record<string, { used: number; limit: number | null }>;
  members: { user_id: string; name: string; email: string; role: string; disabled: boolean; joined: string }[];
  counts: Record<string, number>; totals: Record<string, number>;
  recent_invoices: { number: string; status: string; total_paise: number; issue_date: string; due_date: string }[];
  bills: { id: string; kind: string; title: string; number: string; issue_date: string; total_paise: number; original_bill_id: string | null; payment_id: string | null }[];
  billing_tasks: { id: string; kind: string; status: string; attempts: number; last_error: string | null; created_at: string }[];
  email_problems: { kind: string; to: string; status: string; last_error?: string; created_at: string }[];
  activity: { action: string; detail: string; at: string }[];
  access_expires_at: string;
}
export interface UserRow { id: string; name: string; email: string; email_verified: boolean; disabled: boolean; created_at: string; businesses: number; is_admin: boolean; two_step: boolean; }
export interface HealthCheck { key: string; label: string; status: "ok" | "warning" | "critical"; detail: string; }
export interface Overview {
  as_of: string; businesses: number; users: number; active_7d: number; paying: number; trials: number; complimentary: number; mrr_paise: number; arr_paise: number;
  churn_30d_pct: number | null; trial_conversion_pct: number | null; plan_mix: Record<string, number>; signups: { week: string; label: string; count: number }[];
  revenue: { month: string; label: string; collected_paise: number; refunded_paise: number; net_paise: number }[]; ai_cost_micros_inr: number; ai_requests: number;
  open_tickets: number; health: { status: HealthCheck["status"]; problems: HealthCheck[] };
}
export interface OrgRef { org_id: string; name: string; plan?: string; until?: string | null }
export interface Revenue {
  as_of: string; mrr_paise: number; arr_paise: number; mrr_cancelling_paise: number; paying_by_plan: Record<string, number>; trials: number;
  trial_conversion_pct: number | null; churn_30d_pct: number | null; revenue: Overview["revenue"]; past_due: OrgRef[]; cancelling: OrgRef[]; trials_ending: OrgRef[];
  failed_tasks: { id: string; org_id: string; name: string; kind: string; last_error: string | null; attempts: number; created_at: string }[];
}
export interface AiRow { model?: string; feature?: string; org_id?: string; name?: string; requests: number; ok: number; failed: number; input_tokens: number; output_tokens: number; cost_micros_inr: number; }
export interface AiUsage { period: string; paused: boolean; models: { small: string; large: string }; totals: Record<string, number>; by_model: AiRow[]; by_feature: AiRow[]; top_businesses: AiRow[]; }
export interface ServerError { at: string; request_id: string; method: string; path: string; error: string; where: string; }
export interface Health {
  as_of: string; status: HealthCheck["status"]; checks: HealthCheck[]; recent_errors: ServerError[];
  traffic_24h: { requests: number; errors_5xx: number; errors_4xx: number; slow: number; error_rate_pct: number };
}
export type LaunchStatus = "done" | "todo" | "recommended" | "manual" | "info";
export interface LaunchItem { key: string; group: string; label: string; status: LaunchStatus; detail: string; fix: string; }
export interface Launch { as_of: string; ready: boolean; todo: number; recommended: number; manual: number; items: LaunchItem[]; }
export interface BackupRun {
  id: string; kind: "backup" | "drill"; status: "running" | "done" | "failed"; by: string; started_at: string; finished_at: string | null; key: string | null;
  size_bytes: number | null; documents: number | null; collections: number | null; seconds: number | null; attempts: number | null; error: string | null;
}
export interface Backups {
  as_of: string; config: { configured: boolean; target: "s3" | "dir" | null; where: string | null; problems: string[] };
  last_success: BackupRun | null; last_backup: BackupRun | null; last_drill: BackupRun | null; runs: BackupRun[];
}
export interface PlatformConfig {
  announcement: { active: boolean; text: string; tone: "info" | "warning" }; signups_open: boolean; ai_enabled: boolean;
  ai_models: { small: string | null; large: string | null }; default_models: { small: string; large: string }; updated_by: string | null; updated_at: string | null;
  plans: { key: string; name: string; price_inr: number; limits: Record<string, number | null>; included: string[] }[];
}
export interface AdminRow { user_id: string; name: string; email: string; role: AdminRole; mfa_enabled: boolean; active: boolean; created_at: string; last_sign_in_at: string | null; }
export interface AuditRow { id: string; admin_email: string | null; action: string; target_type: string | null; target_id: string | null; org_id: string | null; reason: string | null; detail: string; ip: string | null; at: string; }
export interface TicketMessage { id: string; author: "customer" | "support"; author_name: string; text: string; at: string; internal: boolean; }
export interface AdminTicket {
  id: string; number: string; subject: string; category: string; status: "open" | "waiting" | "closed"; requester_name: string; requester_email: string;
  created_at: string; updated_at: string; org_id: string; org_name: string; org_plan: string; assigned_to: string | null; unread_by_support: boolean; messages: TicketMessage[];
}

export const ADMIN_KEY = ["admin"] as const;

/** Who is signed in to the console (null = nobody). Uses /auth/session, which always answers 200. */
export function useAdminMe() {
  return useQuery({ queryKey: [...ADMIN_KEY, "me"], queryFn: async () => (await adminGet<{ admin: AdminMe | null }>("/auth/session")).admin, retry: false, staleTime: 60_000 });
}

export function useAdminQuery<T>(name: string, path: string, enabled = true) {
  return useQuery({ queryKey: [...ADMIN_KEY, name, path], queryFn: () => adminGet<T>(path), enabled, retry: false });
}

/** Which console sections each platform role can use (the server enforces the same rules). */
export function can(role: AdminRole | undefined, area: "revenue" | "support" | "settings" | "audit" | "suspend" | "billing_actions"): boolean {
  if (!role) return false;
  if (role === "super_admin") return true;
  if (area === "revenue" || area === "billing_actions") return role === "billing";
  if (area === "support" || area === "suspend") return role === "support";
  return false;
}
