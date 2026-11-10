import { useState } from "react";
import { motion } from "motion/react";
import { FileBarChart, Landmark, Clock4, TrendingUp, Users, Download, FileSpreadsheet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, Panel, PanelTitle, PhaseTag, SampleNote, fadeUp, stagger } from "@/components/common";
import { SimpleSelect } from "@/components/fields";
import { ageingBuckets, customers, financeSummary, invoices, revenueByService } from "@/lib/demo-data";
import { formatINR0 } from "@/lib/format";
import { cn } from "@/lib/utils";

interface ReportDef { key: string; name: string; desc: string; icon: LucideIcon; phase: number }
const reports: ReportDef[] = [
  { key: "pnl", name: "Profit & loss", desc: "Revenue, expenses and net profit for the period.", icon: FileBarChart, phase: 4 },
  { key: "gst", name: "GST summary", desc: "Output tax, input tax credit and net payable — GSTR-1/3B helper.", icon: Landmark, phase: 4 },
  { key: "outstanding", name: "Outstanding payments", desc: "Who owes what, grouped by days past due.", icon: Clock4, phase: 4 },
  { key: "sales", name: "Sales report", desc: "Revenue by month and by service.", icon: TrendingUp, phase: 6 },
  { key: "customers", name: "Customer report", desc: "Segments, lifetime value and activity.", icon: Users, phase: 6 },
];

const periods = [
  { value: "mar-2026", label: "March 2026 (MTD)" },
  { value: "q4", label: "Q4 · Jan–Mar 2026" },
  { value: "fy", label: "FY 2025-26 to date" },
  { value: "fy-prev", label: "FY 2024-25" },
];

function Preview({ k }: { k: string }) {
  const s = financeSummary();
  let rows: [string, string][];
  if (k === "pnl") rows = [["Revenue", formatINR0(s.fy_revenue_paise)], ["Expenses", formatINR0(s.fy_expenses_paise)], ["Net profit", formatINR0(s.fy_profit_paise)]];
  else if (k === "gst") rows = [["Output GST (CGST+SGST+IGST)", formatINR0(s.output_gst_paise)], ["Input tax credit", formatINR0(s.input_gst_paise)], ["Net payable (indicative)", formatINR0(s.output_gst_paise - s.input_gst_paise)]];
  else if (k === "outstanding") rows = ageingBuckets().map((bucket) => [bucket.bucket, formatINR0(bucket.amount_paise)]);
  else if (k === "sales") rows = revenueByService.map((service) => [service.service, formatINR0(service.revenue_paise)]);
  else rows = (["retainer", "project", "lead", "inactive"] as const).map((segment) => [segment[0].toUpperCase() + segment.slice(1), `${customers.filter((customer) => customer.segment === segment).length} customers`]);
  return (
    <div className="divide-y divide-slate-800/80 rounded-xl border border-slate-800" data-testid={`report-preview-${k}`}>
      {rows.map(([a, b]) => (
        <div key={a} className="flex justify-between px-4 py-2.5 text-sm"><span className="text-slate-400">{a}</span><span className="font-mono text-slate-100">{b}</span></div>
      ))}
      {k === "gst" && <p className="px-4 py-2.5 text-[11px] text-slate-500">Based on {invoices.filter((i) => i.status !== "draft").length} sample invoices. Always confirm returns with your CA.</p>}
    </div>
  );
}

export default function Reports() {
  const [active, setActive] = useState("pnl");
  const [period, setPeriod] = useState<Record<string, string>>(() => Object.fromEntries(reports.map((r) => [r.key, "fy"])));
  const cur = reports.find((r) => r.key === active)!;

  return (
    <div>
      <PageHeader eyebrow="Reports" title="Report library" description="Pick a report and period to preview. Exports are planned and clearly marked." />
      <div className="grid gap-6 xl:grid-cols-[1.2fr_1fr]">
        <motion.div variants={stagger} initial="hidden" animate="show" className="grid gap-4 sm:grid-cols-2">
          {reports.map((r) => (
            <motion.div
              key={r.key}
              variants={fadeUp}
              onClick={() => setActive(r.key)}
              data-testid={`report-card-${r.key}`}
              data-active={active === r.key}
              className={cn("panel panel-hover cursor-pointer p-5", active === r.key && "border-sky-500/40 bg-sky-500/[0.04]")}
            >
              <div className="flex items-center justify-between">
                <r.icon className="size-5 text-sky-300" />
                <PhaseTag phase={r.phase} label="Export" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-100">{r.name}</h3>
              <p className="mt-1 text-sm text-slate-400">{r.desc}</p>
              <div className="mt-4" onClick={(e) => e.stopPropagation()}>
                <SimpleSelect value={period[r.key]} onChange={(v) => setPeriod((p) => ({ ...p, [r.key]: v }))} options={periods} testId={`report-period-${r.key}`} className="h-9" />
              </div>
            </motion.div>
          ))}
        </motion.div>
        <Panel testId="report-preview-panel" className="xl:sticky xl:top-24 xl:self-start">
          <PanelTitle title={cur.name} sub={periods.find((p) => p.value === period[cur.key])?.label} right={<SampleNote>Sample preview</SampleNote>} />
          <Preview k={cur.key} />
          <p className="mt-3 text-[11px] text-slate-500">Preview uses FY-to-date sample figures regardless of period. Period filtering runs on the server from Phase {cur.phase}.</p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled className="gap-1.5" data-testid="report-export-pdf"><Download className="size-3.5" /> PDF</Button>
            <Button variant="outline" size="sm" disabled className="gap-1.5" data-testid="report-export-excel"><FileSpreadsheet className="size-3.5" /> Excel</Button>
            <PhaseTag phase={`${cur.phase}`} label="Exports" />
          </div>
        </Panel>
      </div>
    </div>
  );
}
