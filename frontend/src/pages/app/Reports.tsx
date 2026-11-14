import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { Clock4, FileBarChart, FileSpreadsheet, Landmark, Loader2, Lock, Printer, TrendingUp, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PageHeader, Panel, PanelTitle, fadeUp, stagger } from "@/components/common";
import { SimpleSelect } from "@/components/fields";
import { ReportView } from "@/components/reports/ReportView";
import { errorMessage, useMe } from "@/lib/auth";
import { PERIOD_OPTIONS, downloadReportCsv, reportQuery, useReport } from "@/lib/reports";
import type { PeriodChoice, PeriodKey, ReportKey } from "@/lib/reports";
import { formatDateTimeIST } from "@/lib/format";
import { cn } from "@/lib/utils";

interface ReportDef { key: ReportKey; name: string; desc: string; icon: LucideIcon }
const REPORTS: ReportDef[] = [
  { key: "pnl", name: "Profit & loss", desc: "Sales, expenses by category, net profit and cash in/out.", icon: FileBarChart },
  { key: "gst", name: "GST summary", desc: "Output tax by rate and type, input credit, B2B vs B2C — a GSTR-1/3B helper.", icon: Landmark },
  { key: "outstanding", name: "Outstanding payments", desc: "Who owes what, grouped by days overdue. Always as of today.", icon: Clock4 },
  { key: "sales", name: "Sales report", desc: "Sales by month, by item or service and by customer.", icon: TrendingUp },
  { key: "customers", name: "Customer report", desc: "Segments, new customers, sales and balances per customer.", icon: Users },
];
const KEYS = REPORTS.map((r) => r.key);
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const inputCls = "h-9 rounded-md border border-neutral-700 bg-sunken px-2.5 text-sm text-neutral-100 [color-scheme:dark]";

export default function Reports() {
  const me = useMe().data;
  const [params, setParams] = useSearchParams();
  const active = (KEYS.find((k) => k === params.get("report")) ?? "pnl") as ReportKey;
  const [choice, setChoice] = useState<PeriodChoice>({ period: "this_fy" });
  const [downloading, setDownloading] = useState(false);
  const report = useReport(active, choice);
  const def = REPORTS.find((r) => r.key === active)!;

  if (me?.user.role === "staff") {
    return (
      <div>
        <PageHeader eyebrow="Reports" title="Report library" />
        <Panel testId="reports-role-restricted" className="flex items-start gap-3">
          <Lock className="mt-0.5 size-4 text-neutral-400" />
          <div>
            <p className="text-sm font-medium text-neutral-100">Reports need finance access</p>
            <p className="mt-1 text-xs text-neutral-400">Your Staff role covers customers and follow-ups. Ask an owner, admin or accountant for these figures.</p>
          </div>
        </Panel>
      </div>
    );
  }

  const setPeriod = (period: string) => setChoice((c) => ({ period: period as PeriodKey, start: c.start ?? today().slice(0, 8) + "01", end: c.end ?? today() }));
  const download = async () => {
    setDownloading(true);
    try { await downloadReportCsv(active, choice); } catch (err) { toast.error(errorMessage(err, "Couldn't download the report. Please try again.")); } finally { setDownloading(false); }
  };
  const printUrl = `/reports/print/${active}?${reportQuery(choice)}`;
  const isOutstanding = active === "outstanding";

  return (
    <div>
      <PageHeader eyebrow="Reports" title="Report library" description="Live reports from your own invoices, payments and expenses. Download for Excel or print to PDF for your CA." />
      <motion.div variants={stagger} initial="hidden" animate="show" className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {REPORTS.map((r) => (
          <motion.button
            key={r.key}
            type="button"
            variants={fadeUp}
            onClick={() => setParams({ report: r.key }, { replace: true })}
            data-testid={`report-card-${r.key}`}
            data-active={active === r.key}
            className={cn("panel panel-hover p-4 text-left", active === r.key && "border-mint-500/40 bg-mint-500/[0.06]")}
          >
            <r.icon className="size-5 text-mint-300" />
            <h3 className="mt-3 text-sm font-semibold text-neutral-100">{r.name}</h3>
            <p className="mt-1 line-clamp-3 text-xs text-neutral-400">{r.desc}</p>
          </motion.button>
        ))}
      </motion.div>

      <Panel testId="report-panel">
        <PanelTitle title={def.name} sub={report.data ? `${report.data.business} · ${report.data.period.label} · updated ${formatDateTimeIST(report.data.generated_at)}` : def.desc} />
        <div className="mb-5 flex flex-wrap items-end gap-3">
          {!isOutstanding && (
            <div className="w-48">
              <label className="mb-1 block text-[11px] uppercase tracking-wide text-neutral-500" htmlFor="report-period">Period</label>
              <SimpleSelect id="report-period" value={choice.period} onChange={setPeriod} options={PERIOD_OPTIONS} testId="report-period" className="h-9" />
            </div>
          )}
          {!isOutstanding && choice.period === "custom" && (
            <>
              <div><label className="mb-1 block text-[11px] uppercase tracking-wide text-neutral-500" htmlFor="report-start">From</label>
                <input id="report-start" type="date" value={choice.start ?? ""} max={today()} onChange={(e) => setChoice((c) => ({ ...c, start: e.target.value }))} className={inputCls} data-testid="report-start" /></div>
              <div><label className="mb-1 block text-[11px] uppercase tracking-wide text-neutral-500" htmlFor="report-end">To</label>
                <input id="report-end" type="date" value={choice.end ?? ""} onChange={(e) => setChoice((c) => ({ ...c, end: e.target.value }))} className={inputCls} data-testid="report-end" /></div>
            </>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={!report.data || downloading} onClick={() => void download()} className="gap-1.5" data-testid="report-export-excel">
              {downloading ? <Loader2 className="size-3.5 animate-spin" /> : <FileSpreadsheet className="size-3.5" />} Excel (CSV)
            </Button>
            <a href={printUrl} target="_blank" rel="noopener" aria-disabled={!report.data}
              className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border border-neutral-700 px-3 text-sm text-neutral-200 hover:bg-neutral-800", !report.data && "pointer-events-none opacity-50")} data-testid="report-export-pdf">
              <Printer className="size-3.5" /> Print / PDF
            </a>
          </div>
        </div>
        {report.isPending && <p className="flex items-center gap-2 text-sm text-neutral-500" data-testid="report-loading"><Loader2 className="size-4 animate-spin" /> Building report…</p>}
        {report.isError && <p className="text-sm text-red-300" data-testid="report-error">{errorMessage(report.error, "Couldn't build this report.")}</p>}
        {report.data && <ReportView report={report.data} />}
      </Panel>
    </div>
  );
}
