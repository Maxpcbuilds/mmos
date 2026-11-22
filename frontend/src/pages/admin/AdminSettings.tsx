import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { AdminHeader, Box, Pill, ReasonDialog, Table, adminInput, useAdmin } from "@/components/admin/AdminUI";
import { ADMIN_KEY, ROLE_LABEL, adminPatch, adminPost, adminPut, useAdminQuery } from "@/lib/admin";
import type { AdminRole, AdminRow, PlatformConfig } from "@/lib/admin";
import { formatDateTimeIST } from "@/lib/format";

const ROLE_OPTIONS = (["super_admin", "support", "billing"] as AdminRole[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }));
type AdminAct = { title: string; description: string; confirm: string; danger?: boolean; fields?: { key: string; label: string; type: "text" | "select"; options?: { value: string; label: string }[]; defaultValue?: string }[]; run: (v: Record<string, string>) => Promise<{ message: string }> };

export default function AdminSettings() {
  const me = useAdmin();
  const qc = useQueryClient();
  const config = useAdminQuery<PlatformConfig>("config", "/config");
  const admins = useAdminQuery<AdminRow[]>("admins", "/admins");
  const [draft, setDraft] = useState<{ text: string; tone: "info" | "warning"; active: boolean; signups: boolean; ai: boolean; small: string; large: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [act, setAct] = useState<AdminAct | null>(null);

  useEffect(() => {
    const c = config.data;
    if (c) setDraft({ text: c.announcement.text, tone: c.announcement.tone, active: c.announcement.active, signups: c.signups_open, ai: c.ai_enabled, small: c.ai_models.small ?? "", large: c.ai_models.large ?? "" });
  }, [config.data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ADMIN_KEY });
  const c = config.data;

  return (
    <div data-testid="admin-settings">
      <AdminHeader title="Settings" sub="Platform-wide switches. Every change needs a reason and is written to the audit log." />
      {c && draft && (
        <Box title="Platform switches" sub={c.updated_at ? `Last changed ${formatDateTimeIST(c.updated_at)} by ${c.updated_by}` : "Defaults — nothing changed yet"} testId="admin-config">
          <div className="grid gap-5">
            <div>
              <label className="flex items-center justify-between gap-3 text-sm text-neutral-800">Announcement banner (shown to every business)
                <Switch checked={draft.active} onCheckedChange={(v) => setDraft({ ...draft, active: v })} data-testid="config-announcement-active" /></label>
              <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_140px]">
                <input value={draft.text} maxLength={240} onChange={(e) => setDraft({ ...draft, text: e.target.value })} placeholder="e.g. Scheduled maintenance tonight 11 pm – 12 am IST" className={adminInput} data-testid="config-announcement-text" />
                <select value={draft.tone} onChange={(e) => setDraft({ ...draft, tone: e.target.value as "info" | "warning" })} className={adminInput} data-testid="config-announcement-tone"><option value="info">Information</option><option value="warning">Warning</option></select>
              </div>
            </div>
            <label className="flex items-center justify-between gap-3 text-sm text-neutral-800"><span>New sign-ups open<span className="block text-xs text-neutral-500">When off, only people with a team invitation can create an account.</span></span>
              <Switch checked={draft.signups} onCheckedChange={(v) => setDraft({ ...draft, signups: v })} data-testid="config-signups" /></label>
            <label className="flex items-center justify-between gap-3 text-sm text-neutral-800"><span>AI assistant running<span className="block text-xs text-neutral-500">Turn off to pause all AI (chat and AI reminder drafts) — e.g. during a provider outage or cost spike.</span></span>
              <Switch checked={draft.ai} onCheckedChange={(v) => setDraft({ ...draft, ai: v })} data-testid="config-ai" /></label>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs text-neutral-600">Small model (default {c.default_models.small})<input value={draft.small} onChange={(e) => setDraft({ ...draft, small: e.target.value })} placeholder={c.default_models.small} className={`${adminInput} mt-1`} data-testid="config-model-small" /></label>
              <label className="text-xs text-neutral-600">Large model (default {c.default_models.large})<input value={draft.large} onChange={(e) => setDraft({ ...draft, large: e.target.value })} placeholder={c.default_models.large} className={`${adminInput} mt-1`} data-testid="config-model-large" /></label>
            </div>
            <div className="flex justify-end"><Button onClick={() => setConfirming(true)} className="bg-amber-600 text-on-fill hover:bg-amber-700" data-testid="config-save">Save changes</Button></div>
          </div>
        </Box>
      )}
      <ReasonDialog open={confirming} title="Save platform settings" description="These apply to every business within a few seconds." confirm="Save" onClose={() => setConfirming(false)} testId="config-reason"
        onSubmit={async (v) => {
          if (!draft) return;
          await adminPut("/config", { announcement: { active: draft.active, text: draft.text, tone: draft.tone }, signups_open: draft.signups, ai_enabled: draft.ai,
            ai_model_small: draft.small, ai_model_large: draft.large, reason: v.reason });
          toast.success("Settings saved");
          await refresh();
        }} />

      <Box title="Admins" sub="People who can use this console. Each signs in with their own password plus an authenticator code." className="mt-6" testId="admin-admins"
        right={<Button size="sm" onClick={() => setAct({ title: "Add an admin", description: "They need a verified MAXIMUMOS account. They set up their authenticator the first time they sign in here.", confirm: "Add admin",
          fields: [{ key: "email", label: "Their account email", type: "text" }, { key: "role", label: "Role", type: "select", options: ROLE_OPTIONS, defaultValue: "support" }],
          run: (v) => adminPost("/admins", { email: v.email.trim(), role: v.role, reason: v.reason }) })} className="bg-amber-600 text-on-fill hover:bg-amber-700" data-testid="admin-add">Add admin</Button>}>
        {admins.data && (
          <Table head={["Admin", "Role", "Authenticator", "Last sign-in", ""]} minWidth={720}>
            {admins.data.filter((a) => a.active).map((a) => (
              <tr key={a.user_id} data-testid={`admin-row-${a.user_id}`}>
                <td className="px-3 py-2 text-neutral-900">{a.name}<p className="tabular-nums text-xs text-neutral-500">{a.email}</p></td>
                <td className="px-3 py-2"><Pill value="waiting" label={ROLE_LABEL[a.role]} /></td>
                <td className="px-3 py-2"><Pill value={a.mfa_enabled ? "ok" : "pending"} label={a.mfa_enabled ? "set up" : "not yet"} /></td>
                <td className="px-3 py-2 tabular-nums text-xs text-neutral-600">{a.last_sign_in_at ? formatDateTimeIST(a.last_sign_in_at) : "—"}</td>
                <td className="px-3 py-2 text-right">
                  {a.user_id !== me.user_id && (
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setAct({ title: `Change ${a.name}'s role`, description: "They will need to sign in again.", confirm: "Change role",
                        fields: [{ key: "role", label: "New role", type: "select", options: ROLE_OPTIONS, defaultValue: a.role }], run: (v) => adminPatch(`/admins/${a.user_id}`, { role: v.role, reason: v.reason }) })}>Role</Button>
                      <Button size="sm" variant="outline" onClick={() => setAct({ title: `Reset ${a.name}'s authenticator`, description: "For a lost phone. They set it up again at their next sign-in.", confirm: "Reset",
                        run: (v) => adminPost(`/admins/${a.user_id}/reset-mfa`, { reason: v.reason }) })}>Reset 2FA</Button>
                      <Button size="sm" variant="destructive" onClick={() => setAct({ title: `Remove ${a.name} as admin`, description: "Their normal MAXIMUMOS account stays; only console access ends.", confirm: "Remove", danger: true,
                        run: (v) => adminPost(`/admins/${a.user_id}/remove`, { reason: v.reason }) })} data-testid={`admin-remove-${a.user_id}`}>Remove</Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Box>

      {c && (
        <Box title="Plans" sub="Prices and limits come from the code (they must match Razorpay and the public pricing page), so they change with a release." className="mt-6" testId="admin-plans">
          <Table head={["Plan", "Price / month", "Team", "Customers", "Invoices / month", "AI requests"]} minWidth={640}>
            {c.plans.map((p) => (
              <tr key={p.key}><td className="px-3 py-1.5 text-neutral-900">{p.name}</td><td className="px-3 py-1.5 tabular-nums">₹{p.price_inr}</td>
                {(["users", "customers", "invoices_per_month", "ai_requests_per_month"] as const).map((k) => <td key={k} className="px-3 py-1.5 tabular-nums text-neutral-700">{p.limits[k] ?? "∞"}</td>)}</tr>
            ))}
          </Table>
        </Box>
      )}
      {act && <ReasonDialog open title={act.title} description={act.description} confirm={act.confirm} danger={act.danger} fields={act.fields} onClose={() => setAct(null)}
        onSubmit={async (v) => { const r = await act.run(v); toast.success(r.message); await refresh(); }} />}
    </div>
  );
}
