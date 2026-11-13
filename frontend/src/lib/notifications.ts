import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";

export interface NotificationOut { id: string; category: string; title: string; detail: string; link: string; read: boolean; created_at: string; }
export interface NotificationInbox { unread: number; items: NotificationOut[]; }
export type PreferenceKey = "overdue" | "payments" | "leads" | "follow_ups" | "weekly_summary";
export interface PreferenceOut { key: PreferenceKey; label: string; channel: "in_app" | "email"; enabled: boolean; }
export interface PreferencesOut { items: PreferenceOut[]; weekly_summary_active: boolean; }
export interface UnsubscribeInfo { business: string; email_masked: string; category_label: string; unsubscribed: boolean; }

export function useNotificationsKey() {
  const me = useMe().data;
  return ["notifications", me?.user.id, me?.organization.id] as const;
}

export function useInbox() {
  const key = useNotificationsKey();
  return useQuery({ queryKey: [...key, "inbox"], queryFn: () => apiGet<NotificationInbox>("/notifications"), enabled: !!key[2], refetchInterval: 60_000 });
}

export function usePreferences() {
  const key = useNotificationsKey();
  return useQuery({ queryKey: [...key, "preferences"], queryFn: () => apiGet<PreferencesOut>("/notifications/preferences"), enabled: !!key[2] });
}
