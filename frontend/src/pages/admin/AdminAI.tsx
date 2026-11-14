import { useState } from "react";
import { Link } from "react-router-dom";
import { AdminHeader, Box, Kpi, Pill, Table, micros } from "@/components/admin/AdminUI";
import { useAdminQuery } from "@/lib/admin";
import type { AiRow, AiUsage } from "@/lib/admin";

function monthsBack(n: number): { value: string; label: string }[] {
  const out = [];
  const d = new Date();
  for (let i = 0; i < n; i++) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push({ value: `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`, label: m.toLocaleDateString("en-IN", { month: "short", year: "numeric" }) });
  }
  return out;
}

function Rows({ rows, label }: { rows: AiRow[]; label: "model" | "feature" | "name" }) {
  if (rows.length === 0) return <p className="text-sm text-neutral-500">No AI requests in this month.</p>;
  return (
    <Table head={[label === "name" ? "Business" : label === "model" ? "Model" : "Feature", "Requests", "Failed", "Tokens in / out", "Est. cost"]} minWidth={520}>
      {rows.map((r, i) => (
        <tr key={i}>
          <td className="px-3 py-1.5 text-neutral-200">{label === "name" && r.org_id ? <Link className="hover:text-amber-200" to={`/admin/businesses/${r.org_id}`}>{r.name || r.org_id}</Link> : String(r[label] ?? "")}</td>
          <td className="px-3 py-1.5 font-mono">{r.requests}</td><td className="px-3 py-1.5 font-mono text-neutral-400">{r.failed}</td>
          <td className="px-3 py-1.5 font-mono text-xs text-neutral-400">{r.input_tokens.toLocaleString("en-IN")} / {r.output_tokens.toLocaleString("en-IN")}</td>
          <td className="px-3 py-1.5 font-mono">{micros(r.cost_micros_inr)}</td>
        </tr>
      ))}
    </Table>
  );
}

export default function AdminAI() {
  const months = monthsBack(6);
  const [period, setPeriod] = useState(months[0].value);
  const { data, isPending } = useAdminQuery<AiUsage>(`ai-${period}`, `/ai-usage?period=${period}`);
  return (
    <div data-testid="admin-ai">
      <AdminHeader title="AI usage" sub="Gemini requests and estimated cost across all businesses (estimated at paid-tier prices)."
        right={<select value={period} onChange={(e) => setPeriod(e.target.value)} className="h-9 rounded-lg border border-neutral-700 bg-sunken px-3 text-sm text-neutral-100" data-testid="admin-ai-period">{months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>} />
      {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Requests" value={(data.totals.requests ?? 0).toLocaleString("en-IN")} hint={`${data.totals.failed ?? 0} failed`} testId="ai-requests" />
            <Kpi label="Estimated cost" value={micros(data.totals.cost_micros_inr ?? 0)} testId="ai-cost" />
            <Kpi label="Models" value={data.models.small} hint={`large: ${data.models.large}`} testId="ai-models" />
            <div className="rounded-2xl border border-neutral-800 bg-surface p-4"><p className="text-[11px] uppercase tracking-wide text-neutral-500">AI assistant</p><p className="mt-2"><Pill value={data.paused ? "failed" : "ok"} label={data.paused ? "paused" : "running"} testId="ai-status" /></p>
              <Link to="/admin/settings" className="mt-2 inline-block text-xs text-amber-300">Change in Settings</Link></div>
          </div>
          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <Box title="By model" testId="ai-by-model"><Rows rows={data.by_model} label="model" /></Box>
            <Box title="By feature" testId="ai-by-feature"><Rows rows={data.by_feature} label="feature" /></Box>
          </div>
          <Box title="Top businesses by cost" className="mt-6" testId="ai-top"><Rows rows={data.top_businesses} label="name" /></Box>
        </>
      )}
    </div>
  );
}
