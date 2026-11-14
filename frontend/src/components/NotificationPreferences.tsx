import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Panel, PanelTitle } from "@/components/common";
import { apiPut } from "@/lib/api";
import { errorMessage } from "@/lib/auth";
import { useNotificationsKey, usePreferences } from "@/lib/notifications";
import type { PreferenceKey, PreferencesOut } from "@/lib/notifications";

/** Per-person, per-business choices. Billing and delivery-failure notices are always on for owners/admins. */
export function NotificationPreferences() {
  const prefs = usePreferences();
  const qc = useQueryClient();
  const scope = useNotificationsKey();
  const save = useMutation({
    mutationFn: (values: Partial<Record<PreferenceKey, boolean>>) => apiPut<PreferencesOut>("/notifications/preferences", { values }),
    onSuccess: (data) => { qc.setQueryData([...scope, "preferences"], data); toast.success("Notification settings saved"); },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const data = prefs.data;
  return (
    <Panel testId="settings-notifications">
      <PanelTitle title="Notifications" sub="Your own choices for this business. Other members choose theirs." />
      {!data ? <p className="text-sm text-neutral-400">{prefs.isError ? errorMessage(prefs.error) : "Loading…"}</p> : (
        <>
          {(["in_app", "email"] as const).map((channel) => {
            const rows = data.items.filter((i) => i.channel === channel);
            if (!rows.length) return null;
            return (
              <div key={channel} className="mt-2">
                <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">{channel === "in_app" ? "In the app (bell)" : "By email"}</p>
                {rows.map((row) => (
                  <div key={row.key} className="flex items-center justify-between gap-4 border-b border-neutral-800/80 py-3 last:border-0">
                    <div className="min-w-0">
                      <p className="text-sm text-neutral-200">{row.label}</p>
                      {row.key === "weekly_summary" && (
                        <p className="text-xs text-neutral-500" data-testid="notif-weekly-note">
                          {data.weekly_summary_active ? "Mondays at 9:00 AM IST." : <>Only sent when the business switches on the <Link to="/app/automations" className="text-mint-300 hover:text-mint-200">weekly summary automation</Link>.</>}
                        </p>
                      )}
                    </div>
                    <Switch checked={row.enabled} disabled={save.isPending} onCheckedChange={(v: boolean) => save.mutate({ [row.key]: v })} data-testid={`notif-toggle-${row.key}`} aria-label={row.label} />
                  </div>
                ))}
              </div>
            );
          })}
          <p className="mt-3 text-xs text-neutral-500">Owners always get trial and payment notices; owners and admins are told if a customer email can't be delivered.</p>
        </>
      )}
    </Panel>
  );
}
