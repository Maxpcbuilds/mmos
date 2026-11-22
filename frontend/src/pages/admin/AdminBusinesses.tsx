import { useState } from "react";
import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import { AdminHeader, Box, Pill, Table, adminInput } from "@/components/admin/AdminUI";
import { useAdminQuery } from "@/lib/admin";
import type { OrgRow } from "@/lib/admin";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const FILTERS = [
  { value: "all", label: "All" }, { value: "paying", label: "Paying" }, { value: "trial", label: "On trial" }, { value: "free", label: "Free" },
  { value: "complimentary", label: "Complimentary" }, { value: "past_due", label: "Payment overdue" }, { value: "suspended", label: "Suspended" },
];

export default function AdminBusinesses() {
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ q, status, page: String(page) });
  const { data, isPending } = useAdminQuery<{ items: OrgRow[]; total: number }>("orgs", `/organizations?${params}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / 25)) : 1;
  return (
    <div>
      <AdminHeader title="Businesses" sub="Find a business by name, GSTIN or the owner's exact email. Opening one needs a reason, which the business can see." />
      <Box testId="admin-businesses">
        <form onSubmit={(e) => { e.preventDefault(); setQ(draft.trim()); setPage(1); }} className="mb-4 flex flex-wrap gap-2">
          <div className="relative min-w-[16rem] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-500" />
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Business name, GSTIN or owner email" className={cn(adminInput, "pl-9")} data-testid="admin-org-search" />
          </div>
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button key={f.value} type="button" onClick={() => { setStatus(f.value); setPage(1); }} data-testid={`admin-org-filter-${f.value}`}
                className={cn("rounded-full border px-3 py-1 text-xs", status === f.value ? "border-amber-600/60 bg-amber-600/10 text-amber-900" : "border-neutral-300 text-neutral-600 hover:text-neutral-800")}>{f.label}</button>
            ))}
          </div>
        </form>
        {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
        {data && (
          <>
            <p className="mb-2 text-xs text-neutral-500" data-testid="admin-org-total">{data.total} business{data.total === 1 ? "" : "es"}</p>
            <Table head={["Business", "Plan", "Owner", "Team", "Joined"]} testId="admin-org-table">
              {data.items.map((o) => (
                <tr key={o.id} className="hover:bg-neutral-200/30">
                  <td className="px-3 py-2.5"><Link to={`/admin/businesses/${o.id}`} className="font-medium text-neutral-900 hover:text-amber-800" data-testid={`admin-org-${o.id}`}>{o.name}</Link>
                    {o.suspended && <span className="ml-2"><Pill value="suspended" /></span>}<p className="text-xs text-neutral-500">{o.business_type}</p></td>
                  <td className="px-3 py-2.5"><span className="mr-1.5 capitalize text-neutral-800">{o.plan}</span><Pill value={o.phase} /></td>
                  <td className="px-3 py-2.5 text-neutral-700">{o.owner_name}<p className="tabular-nums text-xs text-neutral-500">{o.owner_email}</p></td>
                  <td className="px-3 py-2.5 tabular-nums text-neutral-700">{o.members}</td>
                  <td className="px-3 py-2.5 tabular-nums text-xs text-neutral-600">{o.created_at ? formatDate(o.created_at) : "—"}</td>
                </tr>
              ))}
            </Table>
            {pages > 1 && (
              <div className="mt-3 flex items-center justify-end gap-2 text-xs text-neutral-600">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border border-neutral-300 px-2 py-1 disabled:opacity-40">Previous</button>
                <span>Page {page} of {pages}</span>
                <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="rounded border border-neutral-300 px-2 py-1 disabled:opacity-40">Next</button>
              </div>
            )}
          </>
        )}
      </Box>
    </div>
  );
}
