import { useState } from "react";
import { Link } from "react-router-dom";
import { AdminHeader, Box, Table, adminInput } from "@/components/admin/AdminUI";
import { useAdminQuery } from "@/lib/admin";
import type { AuditRow } from "@/lib/admin";
import { formatDateTimeIST } from "@/lib/format";

const PREFIXES = [
  { value: "", label: "Everything" }, { value: "admin.", label: "Sign-ins & admins" }, { value: "org.", label: "Businesses" }, { value: "user.", label: "Users" },
  { value: "subscription.", label: "Subscriptions" }, { value: "billing.", label: "Refunds" }, { value: "ticket.", label: "Support" }, { value: "config.", label: "Settings" },
];

export default function AdminAudit() {
  const [action, setAction] = useState("");
  const [email, setEmail] = useState("");
  const params = new URLSearchParams({ action, admin_email: email.trim().toLowerCase() });
  const { data, isPending } = useAdminQuery<AuditRow[]>(`audit-${params}`, `/audit?${params}`);
  return (
    <div data-testid="admin-audit">
      <AdminHeader title="Audit log" sub="Every admin action, newest first. Append-only — nothing here can be edited or deleted." />
      <Box>
        <div className="mb-4 flex flex-wrap gap-2">
          <select value={action} onChange={(e) => setAction(e.target.value)} className={`${adminInput} max-w-56`} data-testid="audit-filter">{PREFIXES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select>
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Admin email" className={`${adminInput} max-w-64`} data-testid="audit-email" />
        </div>
        {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
        {data && (
          <Table head={["When", "Admin", "Action", "Target", "Reason / detail", "IP"]} minWidth={900} testId="audit-table">
            {data.map((a) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap px-3 py-1.5 tabular-nums text-xs text-neutral-600">{formatDateTimeIST(a.at)}</td>
                <td className="px-3 py-1.5 text-xs text-neutral-700">{a.admin_email ?? "system"}</td>
                <td className="px-3 py-1.5 tabular-nums text-xs text-amber-900">{a.action}</td>
                <td className="px-3 py-1.5 text-xs">{a.org_id ? <Link className="text-brand-700 hover:text-brand-800" to={`/admin/businesses/${a.org_id}`}>business</Link> : a.target_type ?? ""}</td>
                <td className="px-3 py-1.5 text-xs text-neutral-700">{a.reason}{a.reason && a.detail ? " · " : ""}<span className="text-neutral-500">{a.detail}</span></td>
                <td className="px-3 py-1.5 tabular-nums text-xs text-neutral-500">{a.ip}</td>
              </tr>
            ))}
          </Table>
        )}
      </Box>
    </div>
  );
}
