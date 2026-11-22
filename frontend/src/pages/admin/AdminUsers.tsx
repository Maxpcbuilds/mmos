import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AdminHeader, Box, Pill, ReasonDialog, Table, adminInput, useAdmin } from "@/components/admin/AdminUI";
import { ADMIN_KEY, adminPost, can, useAdminQuery } from "@/lib/admin";
import type { UserRow } from "@/lib/admin";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

type Act = { user: UserRow; kind: "disable" | "enable" | "sign-out" | "reset-two-step" | "erase" };
const COPY = {
  disable: { title: "Disable this account", description: "They are signed out everywhere and can't sign in until enabled. Their businesses and data are untouched.", confirm: "Disable", danger: true },
  enable: { title: "Enable this account", description: "They can sign in again with their password.", confirm: "Enable", danger: false },
  "sign-out": { title: "Sign out everywhere", description: "Ends all their sessions (for example after a lost phone). They can sign in again straight away.", confirm: "Sign out everywhere", danger: false },
  "reset-two-step": { title: "Reset two-step sign-in", description: "For someone who lost their phone and their recovery codes. Check it's really them first (for example, a reply from their registered email). They can then sign in with just their password and set it up again.", confirm: "Reset two-step sign-in", danger: true },
  erase: { title: "Erase this person's data", description: "For a privacy request. Their name, email and password are wiped, they leave every business, and their AI chats and notifications are deleted. This cannot be undone. If they are the only owner of a business, close that business first.", confirm: "Erase for good", danger: true },
};

export default function AdminUsers() {
  const admin = useAdmin();
  const qc = useQueryClient();
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  const [act, setAct] = useState<Act | null>(null);
  const { data, isPending } = useAdminQuery<{ items: UserRow[]; total: number }>("users", `/users?${new URLSearchParams({ q })}`);
  return (
    <div>
      <AdminHeader title="Users" sub="People with a MAXIMUMOS account. Emails are masked unless you search for the exact address." />
      <Box testId="admin-users">
        <form onSubmit={(e) => { e.preventDefault(); setQ(draft.trim()); }} className="relative mb-4 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-500" />
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Name, or exact email" className={cn(adminInput, "pl-9")} data-testid="admin-user-search" />
        </form>
        {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
        {data && (
          <Table head={["Person", "Status", "Businesses", "Joined", ""]} testId="admin-user-table">
            {data.items.map((u) => (
              <tr key={u.id} data-testid={`admin-user-${u.id}`}>
                <td className="px-3 py-2.5 text-neutral-900">{u.name}<p className="tabular-nums text-xs text-neutral-500">{u.email}</p></td>
                <td className="px-3 py-2.5"><div className="flex flex-wrap gap-1">{u.disabled ? <Pill value="failed" label="disabled" /> : <Pill value="ok" label="active" />}{!u.email_verified && <Pill value="pending" label="unverified" />}{u.is_admin && <Pill value="waiting" label="admin" />}{u.two_step && <Pill value="ok" label="2-step" />}</div></td>
                <td className="px-3 py-2.5 tabular-nums text-neutral-700">{u.businesses}</td>
                <td className="px-3 py-2.5 tabular-nums text-xs text-neutral-600">{u.created_at ? formatDate(u.created_at) : "—"}</td>
                <td className="px-3 py-2.5 text-right">
                  {can(admin.role, "suspend") && u.id !== admin.user_id && (
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setAct({ user: u, kind: "sign-out" })} data-testid={`admin-user-signout-${u.id}`}>Sign out</Button>
                      {u.two_step && <Button size="sm" variant="outline" onClick={() => setAct({ user: u, kind: "reset-two-step" })} data-testid={`admin-user-reset-two-step-${u.id}`}>Reset 2-step</Button>}
                      {u.disabled
                        ? <Button size="sm" variant="outline" onClick={() => setAct({ user: u, kind: "enable" })} data-testid={`admin-user-enable-${u.id}`}>Enable</Button>
                        : <Button size="sm" variant="destructive" onClick={() => setAct({ user: u, kind: "disable" })} data-testid={`admin-user-disable-${u.id}`}>Disable</Button>}
                      {admin.role === "super_admin" && !u.is_admin && u.name !== "Erased user" && (
                        <Button size="sm" variant="outline" className="border-red-500/40 text-red-800" onClick={() => setAct({ user: u, kind: "erase" })} data-testid={`admin-user-erase-${u.id}`}>Erase…</Button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Box>
      {act && (
        <ReasonDialog open {...COPY[act.kind]} description={`${act.user.name} · ${COPY[act.kind].description}`} onClose={() => setAct(null)}
          fields={act.kind === "erase" ? [{ key: "confirm", label: "Type their full email address to confirm", type: "text" }] : []}
          onSubmit={async (v) => { const r = await adminPost<{ message: string }>(`/users/${act.user.id}/${act.kind}`, act.kind === "erase" ? { reason: v.reason, confirm: v.confirm } : { reason: v.reason }); toast.success(r.message); await qc.invalidateQueries({ queryKey: ADMIN_KEY }); }} />
      )}
    </div>
  );
}
