import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";

export interface PlatformStatus { announcement: { active: boolean; text: string; tone: "info" | "warning" } | null; signups_open: boolean; }

/** Public: the banner MAXIMUMOS shows everyone, and whether new sign-ups are open (set in the admin console). */
export function usePlatformStatus() {
  return useQuery({ queryKey: ["platform-status"], queryFn: () => apiGet<PlatformStatus>("/platform/status"), staleTime: 60_000, refetchInterval: 5 * 60_000 });
}
