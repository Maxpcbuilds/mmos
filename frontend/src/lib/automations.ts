import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";

export type AutomationKey = "payment_reminders" | "weekly_summary";
export type AutomationState = "on" | "off" | "paused" | "unavailable";
export interface LastRun { at: string; status: string; summary: string; }
export interface AutomationOut {
  key: string; name: string; description: string; schedule: string; channel: string; available: boolean;
  unavailable_reason: string | null; required_plan: string; entitled: boolean; enabled: boolean; state: AutomationState;
  contact_email: string | null; email_on: boolean; whatsapp_on: boolean; next_run_at: string | null; last_run: LastRun | null; sent_30d: number; failed_30d: number;
}
export interface AutomationList { plan: string; plan_name: string; can_manage: boolean; can_start_trial: boolean; items: AutomationOut[]; }
export interface AutomationUpdate { enabled: boolean; contact_email?: string; email?: boolean; whatsapp?: boolean; }
export interface UpcomingReminder {
  invoice_id: string; number: string; customer_name: string; email: string; stage_label: string;
  days_overdue: number; balance_paise: number; will_send: boolean; reason: string | null; owner_date: boolean;
  email_send: boolean; email_reason: string | null;
  whatsapp_used: boolean; whatsapp_label: string; whatsapp_send: boolean; whatsapp_reason: string | null;
}
export interface UpcomingReminders { run_at: string; run_date: string; sending: number; held: number; items: UpcomingReminder[]; }
export interface EmailPreview { subject: string; html: string; to_label: string; sample: boolean; }
export type DeliveryStatus = "queued" | "sending" | "sent" | "failed" | "skipped";
export type WhatsAppReceipt = "sent" | "delivered" | "read" | "failed";
export interface DeliveryOut {
  id: string; channel: "email" | "whatsapp"; kind: string; automation: string | null; to: string; subject: string; status: DeliveryStatus; attempts: number;
  detail: string | null; created_at: string; sent_at: string | null; next_attempt_at: string | null; wa_status: WhatsAppReceipt | null;
}
export interface RunOut { job: string; period: string; status: string; at: string; summary: string; }
export interface AutomationActivity { deliveries: DeliveryOut[]; runs: RunOut[]; }

/** Scoped by user + business so switching business never shows another business's automations. */
export function useAutomationsKey() {
  const me = useMe().data;
  return ["automations", me?.user.id, me?.organization.id] as const;
}

export function useAutomations(enabled = true) {
  const key = useAutomationsKey();
  return useQuery({ queryKey: [...key, "list"], queryFn: () => apiGet<AutomationList>("/automations"), enabled: enabled && !!key[2] });
}

export function useUpcomingReminders(enabled: boolean) {
  const key = useAutomationsKey();
  return useQuery({ queryKey: [...key, "upcoming"], queryFn: () => apiGet<UpcomingReminders>("/automations/payment_reminders/upcoming"), enabled: enabled && !!key[2] });
}

export function useAutomationActivity(enabled = true) {
  const key = useAutomationsKey();
  return useQuery({ queryKey: [...key, "activity"], queryFn: () => apiGet<AutomationActivity>("/automations/activity"), enabled: enabled && !!key[2], refetchInterval: 60_000 });
}

export function useEmailPreview(key: AutomationKey | null) {
  const scope = useAutomationsKey();
  return useQuery({ queryKey: [...scope, "preview", key], queryFn: () => apiGet<EmailPreview>(`/automations/${key}/preview`), enabled: !!key && !!scope[2], staleTime: 0 });
}
