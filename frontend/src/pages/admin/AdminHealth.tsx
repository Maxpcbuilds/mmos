import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminHeader, Box, Kpi, Pill } from "@/components/admin/AdminUI";
import { useAdminQuery } from "@/lib/admin";
import type { Health } from "@/lib/admin";
import { formatDateTimeIST } from "@/lib/format";

export default function AdminHealth() {
  const { data, isPending, refetch, isFetching } = useAdminQuery<Health>("health", "/health");
  return (
    <div data-testid="admin-health">
      <AdminHeader title="System health" sub="Is everything that runs in the background actually running?"
        right={<Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching} className="gap-1.5" data-testid="admin-health-refresh"><RefreshCw className="size-3.5" /> Refresh</Button>} />
      {isPending && <p className="text-sm text-slate-500">Loading…</p>}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4"><p className="text-[11px] uppercase tracking-wide text-slate-500">Overall</p><p className="mt-2"><Pill value={data.status} testId="admin-health-status" /></p><p className="mt-1 text-[11px] text-slate-500">{formatDateTimeIST(data.as_of)}</p></div>
            <Kpi label="API requests (24 h)" value={data.traffic_24h.requests.toLocaleString("en-IN")} testId="health-requests" />
            <Kpi label="Server errors (24 h)" value={`${data.traffic_24h.errors_5xx} · ${data.traffic_24h.error_rate_pct}%`} hint={`${data.traffic_24h.errors_4xx} refused requests (4xx)`} testId="health-errors" />
            <Kpi label="Slow responses (> 2 s)" value={String(data.traffic_24h.slow)} testId="health-slow" />
          </div>
          <Box title="Checks" className="mt-6" testId="admin-health-checks">
            <ul className="divide-y divide-slate-800">
              {data.checks.map((c) => (
                <li key={c.key} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`health-${c.key}`}>
                  <div className="min-w-0"><p className="text-sm font-medium text-slate-100">{c.label}</p><p className="text-xs text-slate-400">{c.detail}</p></div>
                  <Pill value={c.status} />
                </li>
              ))}
            </ul>
          </Box>
        </>
      )}
    </div>
  );
}
