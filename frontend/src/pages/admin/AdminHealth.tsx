import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DatabaseBackup, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AdminHeader, Box, Kpi, Pill, ReasonDialog, Table, useAdmin } from "@/components/admin/AdminUI";
import { ADMIN_KEY, adminPost, useAdminQuery } from "@/lib/admin";
import type { BackupRun, Backups, Health } from "@/lib/admin";
import { formatDateTimeIST } from "@/lib/format";

const size = (bytes: number | null) => (bytes == null ? "—" : bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);

function BackupsBox() {
  const qc = useQueryClient();
  const { data } = useAdminQuery<Backups>("backups", "/backups");
  const [action, setAction] = useState<"run" | "drill" | null>(null);
  const after = (run: BackupRun) => {
    void qc.invalidateQueries({ queryKey: [...ADMIN_KEY] });
    if (run.status === "done") toast.success(run.kind === "backup" ? `Backup saved (${size(run.size_bytes)}, ${run.documents} records)` : `Restore test passed (${run.documents} records)`);
    else toast.error(run.error ?? "It did not work");
  };
  if (!data) return null;
  return (
    <Box title="Backups" sub={data.config.configured ? `Encrypted daily backups to ${data.config.where} · test-restored every week` : "Not set up yet"} className="mt-6" testId="admin-backups"
      right={data.config.configured ? (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAction("run")} data-testid="backup-run"><DatabaseBackup className="size-3.5" /> Back up now</Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAction("drill")} data-testid="backup-drill"><ShieldCheck className="size-3.5" /> Test restore</Button>
        </div>
      ) : undefined}>
      {!data.config.configured && (
        <p className="text-sm text-amber-200" data-testid="backups-not-configured">{data.config.problems.join(" · ")}. See the Launch checklist for how to set them up.</p>
      )}
      {data.runs.length > 0 && (
        <Table head={["Started", "What", "Result", "Size", "Records", "By"]} testId="backup-runs" minWidth={620}>
          {data.runs.slice(0, 10).map((r) => (
            <tr key={r.id} className="text-neutral-300">
              <td className="px-3 py-2 text-xs">{formatDateTimeIST(r.started_at)}</td>
              <td className="px-3 py-2 text-xs">{r.kind === "backup" ? "Backup" : "Restore test"}</td>
              <td className="px-3 py-2"><Pill value={r.status} />{r.error && <p className="mt-1 max-w-xs text-[11px] text-red-300">{r.error}</p>}</td>
              <td className="px-3 py-2 font-mono text-xs">{r.kind === "backup" ? size(r.size_bytes) : "—"}</td>
              <td className="px-3 py-2 font-mono text-xs">{r.documents ?? "—"}</td>
              <td className="px-3 py-2 text-xs text-neutral-500">{r.by}</td>
            </tr>
          ))}
        </Table>
      )}
      <ReasonDialog open={action !== null} testId="backup-dialog"
        title={action === "run" ? "Back up the database now" : "Test-restore the latest backup"}
        description={action === "run" ? "Saves an encrypted copy of every business's data to backup storage. Takes a few seconds to a few minutes." : "Downloads the newest backup, decrypts it and checks every record against its list. Nothing is changed."}
        confirm={action === "run" ? "Back up now" : "Run the test"} onClose={() => setAction(null)}
        onSubmit={async ({ reason }) => after(await adminPost<BackupRun>(action === "run" ? "/backups/run" : "/backups/drill", { reason }))} />
    </Box>
  );
}

export default function AdminHealth() {
  const me = useAdmin();
  const { data, isPending, refetch, isFetching } = useAdminQuery<Health>("health", "/health");
  return (
    <div data-testid="admin-health">
      <AdminHeader title="System health" sub="Is everything that runs in the background actually running? Critical problems are also emailed to you."
        right={<Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching} className="gap-1.5" data-testid="admin-health-refresh"><RefreshCw className="size-3.5" /> Refresh</Button>} />
      {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-2xl border border-neutral-800 bg-surface p-4"><p className="text-[11px] uppercase tracking-wide text-neutral-500">Overall</p><p className="mt-2"><Pill value={data.status} testId="admin-health-status" /></p><p className="mt-1 text-[11px] text-neutral-500">{formatDateTimeIST(data.as_of)}</p></div>
            <Kpi label="API requests (24 h)" value={data.traffic_24h.requests.toLocaleString("en-IN")} testId="health-requests" />
            <Kpi label="Server errors (24 h)" value={`${data.traffic_24h.errors_5xx} · ${data.traffic_24h.error_rate_pct}%`} hint={`${data.traffic_24h.errors_4xx} refused requests (4xx)`} testId="health-errors" />
            <Kpi label="Slow responses (> 2 s)" value={String(data.traffic_24h.slow)} testId="health-slow" />
          </div>
          <Box title="Checks" className="mt-6" testId="admin-health-checks">
            <ul className="divide-y divide-neutral-800">
              {data.checks.map((c) => (
                <li key={c.key} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`health-${c.key}`}>
                  <div className="min-w-0"><p className="text-sm font-medium text-neutral-100">{c.label}</p><p className="text-xs text-neutral-400 [overflow-wrap:anywhere]">{c.detail}</p></div>
                  <Pill value={c.status} />
                </li>
              ))}
            </ul>
          </Box>
          {me.role === "super_admin" && <BackupsBox />}
          <Box title="Recent server errors" sub="Unhandled errors from the last 14 days. A customer who saw one was shown its reference." className="mt-6" testId="admin-recent-errors">
            {data.recent_errors.length === 0 ? <p className="text-sm text-neutral-500" data-testid="no-recent-errors">None in the last 14 days.</p> : (
              <Table head={["When", "Reference", "Request", "Error", "Where"]} minWidth={640}>
                {data.recent_errors.map((e) => (
                  <tr key={e.request_id + e.at} className="text-neutral-300">
                    <td className="px-3 py-2 text-xs">{formatDateTimeIST(e.at)}</td>
                    <td className="px-3 py-2 font-mono text-xs">{e.request_id}</td>
                    <td className="px-3 py-2 font-mono text-xs">{e.method} {e.path}</td>
                    <td className="px-3 py-2 text-xs text-red-200">{e.error}</td>
                    <td className="px-3 py-2 font-mono text-xs text-neutral-500">{e.where}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Box>
        </>
      )}
    </div>
  );
}
