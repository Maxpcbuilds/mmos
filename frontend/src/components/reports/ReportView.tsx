import { formatCell } from "@/lib/reports";
import type { CellKind, ReportOut } from "@/lib/reports";
import { cn } from "@/lib/utils";

const ALIGN: Record<CellKind, string> = { text: "text-left", date: "text-left", money: "text-right", number: "text-right", percent: "text-right" };

/** One renderer for every report: summary figures, then tables, then notes. `paper` = light print layout. */
export function ReportView({ report, paper = false }: { report: ReportOut; paper?: boolean }) {
  const muted = paper ? "text-neutral-500" : "text-neutral-400";
  const strong = paper ? "text-neutral-900" : "text-neutral-100";
  const line = paper ? "border-neutral-200" : "border-neutral-800";
  return (
    <div data-testid={`report-view-${report.key}`}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {report.summary.map((stat) => (
          <div key={stat.label} className={cn("rounded-xl border p-3.5", line, paper ? "bg-white" : "bg-sunken/60")} data-testid="report-stat">
            <p className={cn("text-[11px] uppercase tracking-wide", muted)}>{stat.label}</p>
            <p className={cn("mt-1 font-mono text-lg font-semibold", strong)}>{formatCell(stat.value, stat.kind)}</p>
          </div>
        ))}
      </div>
      {report.sections.map((section) => (
        <section key={section.title} className="mt-6">
          <h3 className={cn("mb-2 text-sm font-semibold", strong)}>{section.title}</h3>
          {section.rows.length === 0 ? (
            <p className={cn("rounded-xl border border-dashed p-4 text-sm", line, muted)} data-testid="report-section-empty">Nothing in this period.</p>
          ) : (
            <div className={cn("overflow-x-auto rounded-xl border", line)}>
              <table className="w-full min-w-[480px] text-sm">
                <thead>
                  <tr className={cn("border-b text-[11px] uppercase tracking-wide", line, muted)}>
                    {section.columns.map((c) => <th key={c.label} className={cn("px-3.5 py-2 font-medium", ALIGN[c.kind])}>{c.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {section.rows.map((row, i) => (
                    <tr key={i} className={cn("border-b last:border-0", paper ? "border-neutral-100" : "border-neutral-800/70")}>
                      {row.map((value, j) => (
                        <td key={j} className={cn("px-3.5 py-2", ALIGN[section.columns[j].kind], section.columns[j].kind === "text" ? strong : "font-mono " + (paper ? "text-neutral-800" : "text-neutral-200"))}>
                          {formatCell(value, section.columns[j].kind)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {section.total && (
                  <tfoot>
                    <tr className={cn("border-t font-semibold", line, strong)}>
                      {section.total.map((value, j) => <td key={j} className={cn("px-3.5 py-2", ALIGN[section.columns[j].kind], j > 0 && "font-mono")}>{formatCell(value, section.columns[j].kind)}</td>)}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </section>
      ))}
      {report.notes.length > 0 && (
        <ul className={cn("mt-5 list-disc space-y-1 pl-5 text-xs", muted)} data-testid="report-notes">
          {report.notes.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
    </div>
  );
}
