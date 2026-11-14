import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminHeader, Box, Kpi, Pill } from "@/components/admin/AdminUI";
import { useAdminQuery } from "@/lib/admin";
import type { Launch, LaunchStatus } from "@/lib/admin";
import { formatDateTimeIST } from "@/lib/format";

const LABEL: Record<LaunchStatus, string> = { done: "done", todo: "to do", recommended: "recommended", manual: "check by hand", info: "info" };

/** Launch checklist (super admin): checked from the live configuration, not ticked by hand. */
export default function AdminLaunch() {
  const { data, isPending, refetch, isFetching, error } = useAdminQuery<Launch>("launch", "/launch");
  const groups = data ? [...new Set(data.items.map((i) => i.group))] : [];
  return (
    <div data-testid="admin-launch">
      <AdminHeader title="Launch checklist" sub="What still needs doing before real customers use MAXIMUMOS. Each line is checked from the server's actual settings and data."
        right={<Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching} className="gap-1.5" data-testid="admin-launch-refresh"><RefreshCw className="size-3.5" /> Check again</Button>} />
      {isPending && <p className="text-sm text-neutral-500">Checking…</p>}
      {error && <p className="text-sm text-red-300">Could not load the checklist.</p>}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-2xl border border-neutral-800 bg-surface p-4" data-testid="launch-verdict">
              <p className="text-[11px] uppercase tracking-wide text-neutral-500">Ready to launch?</p>
              <p className={`mt-1.5 text-xl font-semibold ${data.ready ? "text-emerald-300" : "text-amber-200"}`}>{data.ready ? "Yes" : "Not yet"}</p>
              <p className="mt-1 text-[11px] text-neutral-500">{formatDateTimeIST(data.as_of)}</p>
            </div>
            <Kpi label="To do" value={String(data.todo)} hint="must be fixed first" testId="launch-todo" />
            <Kpi label="Recommended" value={String(data.recommended)} testId="launch-recommended" />
            <Kpi label="Check by hand" value={String(data.manual)} hint="only a person can confirm" testId="launch-manual" />
          </div>
          {groups.map((group) => (
            <Box key={group} title={group} className="mt-6" testId={`launch-group-${group.toLowerCase().replace(/\s+/g, "-")}`}>
              <ul className="divide-y divide-neutral-800">
                {data.items.filter((i) => i.group === group).map((i) => (
                  <li key={i.key} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`launch-${i.key}`}>
                    <div className="min-w-0 max-w-3xl">
                      <p className="text-sm font-medium text-neutral-100">{i.label}</p>
                      <p className="text-xs text-neutral-400 [overflow-wrap:anywhere]">{i.detail}</p>
                      {i.fix && <p className="mt-1 text-xs text-mint-200/90 [overflow-wrap:anywhere]">→ {i.fix}</p>}
                    </div>
                    <Pill value={i.status} label={LABEL[i.status]} testId={`launch-${i.key}-status`} />
                  </li>
                ))}
              </ul>
            </Box>
          ))}
          <p className="mt-6 text-xs text-neutral-500">Step-by-step instructions for every item are in the repository at ops/RUNBOOK.md.</p>
        </>
      )}
    </div>
  );
}
