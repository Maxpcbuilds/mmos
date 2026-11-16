import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AdminHeader, Box, Kpi, Pill, micros, pct, useAdmin } from "@/components/admin/AdminUI";
import { can, useAdminQuery } from "@/lib/admin";
import type { Overview } from "@/lib/admin";
import { formatDateTimeIST, formatINR0 } from "@/lib/format";

const MIX_LABEL: Record<string, string> = { free: "Free", trial: "On trial", complimentary: "Complimentary", starter: "Starter", professional: "Professional", business: "Business" };

export default function AdminDashboard() {
  const admin = useAdmin();
  const { data, isPending, isError } = useAdminQuery<Overview>("overview", "/overview");
  if (isPending) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (isError || !data) return <p className="text-sm text-red-300">Couldn't load the dashboard.</p>;
  const mixTotal = Math.max(1, Object.values(data.plan_mix).reduce((a, b) => a + b, 0));
  return (
    <div data-testid="admin-dashboard">
      <AdminHeader title="Dashboard" sub={`The whole platform at a glance · ${formatDateTimeIST(data.as_of)}`} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Businesses" value={data.businesses.toLocaleString("en-IN")} hint={`${data.active_7d} active in the last 7 days · ${data.users} people`} testId="kpi-businesses" />
        <Kpi label="Paying" value={data.paying.toLocaleString("en-IN")} hint={`${data.trials} on trial · ${data.complimentary} complimentary`} testId="kpi-paying" />
        <Kpi label="MRR (before GST)" value={formatINR0(data.mrr_paise)} hint={`ARR ${formatINR0(data.arr_paise)}`} testId="kpi-mrr" />
        <Kpi label="Churn · trial conversion" value={`${pct(data.churn_30d_pct)} · ${pct(data.trial_conversion_pct)}`} hint="Last 30 days · trials that ended in the last 90 days" testId="kpi-churn" />
        <Kpi label="AI this month" value={micros(data.ai_cost_micros_inr)} hint={`${data.ai_requests.toLocaleString("en-IN")} requests (estimated cost)`} testId="kpi-ai" />
        <Kpi label="Open support tickets" value={String(data.open_tickets)} testId="kpi-tickets" />
        <div className="col-span-2 rounded-2xl border border-neutral-800 bg-surface p-4" data-testid="kpi-health">
          <div className="flex items-center justify-between"><p className="text-[11px] uppercase tracking-wide text-neutral-500">System health</p><Pill value={data.health.status} /></div>
          {data.health.problems.length === 0 ? <p className="mt-2 text-sm text-neutral-300">Everything is running normally.</p> : (
            <ul className="mt-2 space-y-1 text-xs text-neutral-300">{data.health.problems.slice(0, 3).map((p) => <li key={p.key}><b className="text-neutral-100">{p.label}:</b> {p.detail}</li>)}</ul>
          )}
          <Link to="/admin/health" className="mt-2 inline-block text-xs text-amber-300 hover:text-amber-200">Open system health</Link>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Box title="Money collected" sub="Subscription bills minus refunds, by month" testId="admin-revenue-chart">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.revenue.map((r) => ({ month: r.label, net: r.net_paise / 100 }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
                <XAxis dataKey="month" stroke="#737373" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#737373" fontSize={11} tickLine={false} axisLine={false} width={60} tickFormatter={(v: number) => `₹${v.toLocaleString("en-IN")}`} />
                <Tooltip cursor={{ fill: "#26262655" }} contentStyle={{ background: "#101212", border: "1px solid #3A3F3F", borderRadius: 8 }} formatter={(v: number) => [`₹${v.toLocaleString("en-IN")}`, "Net"]} />
                <Bar animationDuration={450} dataKey="net" fill="#FBBF24" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Box>
        <Box title="New businesses" sub="Sign-ups per week (IST)" testId="admin-signups-chart">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.signups}>
                <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
                <XAxis dataKey="label" stroke="#737373" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} stroke="#737373" fontSize={11} tickLine={false} axisLine={false} width={30} />
                <Tooltip cursor={{ fill: "#26262655" }} contentStyle={{ background: "#101212", border: "1px solid #3A3F3F", borderRadius: 8 }} />
                <Bar animationDuration={450} dataKey="count" name="Businesses" fill="#1DAA82" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Box>
      </div>

      <Box title="Plan mix" sub="Every business by what it has right now" className="mt-6" testId="admin-plan-mix">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(data.plan_mix).map(([key, count]) => (
            <div key={key}>
              <div className="flex justify-between text-sm"><span className="text-neutral-300">{MIX_LABEL[key] ?? key}</span><span className="font-mono text-neutral-100">{count}</span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-800"><div className="h-full rounded-full bg-amber-400" style={{ width: `${(count / mixTotal) * 100}%` }} /></div>
            </div>
          ))}
        </div>
        {can(admin.role, "revenue") && <Link to="/admin/revenue" className="mt-4 inline-block text-xs text-amber-300 hover:text-amber-200">Revenue details</Link>}
      </Box>
    </div>
  );
}
