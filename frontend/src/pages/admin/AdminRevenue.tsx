import { Link } from "react-router-dom";
import { AdminHeader, Box, Kpi, Pill, Table, pct } from "@/components/admin/AdminUI";
import { useAdminQuery } from "@/lib/admin";
import type { OrgRef, Revenue } from "@/lib/admin";
import { formatDate, formatDateTimeIST, formatINR, formatINR0 } from "@/lib/format";

function OrgList({ rows, empty, label }: { rows: OrgRef[]; empty: string; label: string }) {
  if (rows.length === 0) return <p className="text-sm text-neutral-500">{empty}</p>;
  return (
    <ul className="divide-y divide-neutral-200 text-sm">
      {rows.map((r) => (
        <li key={r.org_id} className="flex flex-wrap justify-between gap-2 py-2">
          <Link to={`/admin/businesses/${r.org_id}`} className="text-neutral-800 hover:text-amber-800">{r.name}</Link>
          <span className="text-xs text-neutral-600"><span className="capitalize">{r.plan}</span>{r.until ? ` · ${label} ${formatDate(r.until)}` : ""}</span>
        </li>
      ))}
    </ul>
  );
}

export default function AdminRevenue() {
  const { data, isPending, isError } = useAdminQuery<Revenue>("revenue", "/revenue");
  if (isPending) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (isError || !data) return <p className="text-sm text-red-700">Couldn't load revenue.</p>;
  return (
    <div data-testid="admin-revenue">
      <AdminHeader title="Revenue" sub={`Subscriptions across every business · ${formatDateTimeIST(data.as_of)}`} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="MRR (before GST)" value={formatINR0(data.mrr_paise)} hint={`ARR ${formatINR0(data.arr_paise)}`} testId="rev-mrr" />
        <Kpi label="Cancelling (won't renew)" value={formatINR0(data.mrr_cancelling_paise)} testId="rev-cancelling" />
        <Kpi label="Churn, last 30 days" value={pct(data.churn_30d_pct)} hint="Paid access that ended ÷ paying + ended" testId="rev-churn" />
        <Kpi label="Trial → paid" value={pct(data.trial_conversion_pct)} hint={`${data.trials} on trial now`} testId="rev-conversion" />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Box title="Paying businesses by plan" testId="rev-by-plan">
          {Object.entries(data.paying_by_plan).map(([k, v]) => <div key={k} className="flex justify-between py-1 text-sm"><span className="capitalize text-neutral-700">{k}</span><span className="tabular-nums text-neutral-900">{v}</span></div>)}
        </Box>
        <Box title="Payment overdue" sub="In the 7-day grace period — worth a call" testId="rev-past-due"><OrgList rows={data.past_due} empty="No failed payments." label="grace until" /></Box>
        <Box title="Trials ending in 3 days without autopay" testId="rev-trials-ending"><OrgList rows={data.trials_ending} empty="None right now." label="ends" /></Box>
      </div>
      <Box title="Money collected by month" sub="Bills minus refunds (last 12 months)" className="mt-6" testId="rev-months">
        <Table head={["Month", "Collected", "Refunded", "Net"]} minWidth={420}>
          {data.revenue.map((r) => (
            <tr key={r.month}><td className="px-3 py-1.5 text-neutral-700">{r.label}</td><td className="px-3 py-1.5 tabular-nums">{formatINR(r.collected_paise)}</td>
              <td className="px-3 py-1.5 tabular-nums text-neutral-600">{formatINR(r.refunded_paise)}</td><td className="px-3 py-1.5 tabular-nums text-neutral-900">{formatINR(r.net_paise)}</td></tr>
          ))}
        </Table>
      </Box>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Box title="Cancelled, still inside their paid month" testId="rev-cancelling-list"><OrgList rows={data.cancelling} empty="Nobody is cancelling." label="access until" /></Box>
        <Box title="Billing follow-ups that gave up" sub="Cancellations or refunds Razorpay kept refusing — handle by hand" testId="rev-failed-tasks">
          {data.failed_tasks.length === 0 ? <p className="text-sm text-neutral-500">None.</p> : (
            <ul className="space-y-1.5 text-xs text-neutral-700">{data.failed_tasks.map((t) => <li key={t.id}><Pill value="failed" /> {t.kind} · <Link className="text-amber-800" to={`/admin/businesses/${t.org_id}`}>{t.name}</Link> · {t.last_error}</li>)}</ul>
          )}
        </Box>
      </div>
    </div>
  );
}
