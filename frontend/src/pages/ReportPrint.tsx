import { useEffect } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReportView } from "@/components/reports/ReportView";
import { errorMessage } from "@/lib/auth";
import { useReport } from "@/lib/reports";
import type { PeriodKey, ReportKey } from "@/lib/reports";
import { formatDateTimeIST } from "@/lib/format";

const KEYS: ReportKey[] = ["pnl", "gst", "outstanding", "sales", "customers"];

/** Paper layout of one report for printing or "Save as PDF" (opened in a new tab from Reports). */
export default function ReportPrint() {
  const { key } = useParams();
  const [params] = useSearchParams();
  const reportKey = (KEYS.find((k) => k === key) ?? "pnl") as ReportKey;
  const report = useReport(reportKey, { period: (params.get("period") ?? "this_fy") as PeriodKey, start: params.get("start") ?? undefined, end: params.get("end") ?? undefined });

  useEffect(() => { if (report.data) document.title = `${report.data.title} · ${report.data.period.label} · ${report.data.business}`; }, [report.data]);

  return (
    <div className="min-h-screen bg-neutral-100 px-4 py-6 print:bg-white print:p-0">
      <div className="mx-auto max-w-4xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <Link to={`/app/reports?report=${reportKey}`} className="inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-neutral-900" data-testid="report-print-back"><ArrowLeft className="size-4" /> Reports</Link>
          <Button size="sm" disabled={!report.data} onClick={() => window.print()} className="gap-1.5" data-testid="report-print-button"><Printer className="size-4" /> Print / Save as PDF</Button>
        </div>
        <article className="rounded-xl border border-neutral-200 bg-white p-6 text-neutral-900 shadow-sm sm:p-8 print:border-0 print:p-0 print:shadow-none" data-testid="report-paper">
          {report.isPending && <p className="text-sm text-neutral-500">Building report…</p>}
          {report.isError && <p className="text-sm text-red-600">{errorMessage(report.error, "Couldn't build this report.")}</p>}
          {report.data && (
            <>
              <header className="mb-6 border-b border-neutral-200 pb-4">
                <p className="text-xs font-semibold uppercase tracking-widest text-neutral-500">{report.data.business}</p>
                <h1 className="mt-1 text-2xl font-bold">{report.data.title}</h1>
                <p className="mt-1 text-sm text-neutral-600">{report.data.period.label} · generated {formatDateTimeIST(report.data.generated_at)} by MAXIMUMOS</p>
              </header>
              <ReportView report={report.data} paper />
            </>
          )}
        </article>
      </div>
    </div>
  );
}
