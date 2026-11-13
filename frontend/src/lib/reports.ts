// Mirrors backend/models/reports.py — keep in sync by hand. Money is integer paise.
import { useQuery } from "@tanstack/react-query";
import { ApiError, apiGet } from "./api";
import { useMe } from "./auth";
import { FINANCE_KEY } from "./finance";
import { formatDate, formatINR } from "./format";

export type ReportKey = "pnl" | "gst" | "outstanding" | "sales" | "customers";
export type PeriodKey = "this_month" | "last_month" | "this_quarter" | "last_quarter" | "this_fy" | "last_fy" | "custom";
export type CellKind = "text" | "money" | "number" | "percent" | "date";
export type Cell = number | string | null;
export interface ReportOut {
  key: ReportKey; title: string; business: string; generated_at: string;
  period: { key: string; label: string; start: string; end: string };
  summary: { label: string; value: Cell; kind: CellKind }[];
  sections: { title: string; columns: { label: string; kind: CellKind }[]; rows: Cell[][]; total: Cell[] | null }[];
  notes: string[];
}
export interface PeriodChoice { period: PeriodKey; start?: string; end?: string }

export const PERIOD_OPTIONS: { value: PeriodKey; label: string }[] = [
  { value: "this_month", label: "This month" }, { value: "last_month", label: "Last month" },
  { value: "this_quarter", label: "This quarter" }, { value: "last_quarter", label: "Last quarter" },
  { value: "this_fy", label: "This financial year" }, { value: "last_fy", label: "Last financial year" },
  { value: "custom", label: "Custom dates" },
];

export function reportQuery({ period, start, end }: PeriodChoice): string {
  const params = new URLSearchParams({ period });
  if (period === "custom" && start && end) { params.set("start", start); params.set("end", end); }
  return params.toString();
}

/** Reports refresh with every invoice, payment and expense change (nested under the finance key). */
export function useReport(key: ReportKey, choice: PeriodChoice) {
  const me = useMe().data;
  const ready = choice.period !== "custom" || (!!choice.start && !!choice.end);
  return useQuery({
    queryKey: [...FINANCE_KEY, "report", key, reportQuery(choice), me?.organization.id],
    queryFn: () => apiGet<ReportOut>(`/reports/${key}?${reportQuery(choice)}`),
    enabled: !!me && me.user.role !== "staff" && ready,
    retry: (count, err) => !(err instanceof ApiError && err.status === 422) && count < 2,
  });
}

/** Downloads the CSV through the session cookie (no token in the URL). Opens in Excel / Google Sheets. */
export async function downloadReportCsv(key: ReportKey, choice: PeriodChoice): Promise<void> {
  const res = await fetch(`/api/v1/reports/${key}/csv?${reportQuery(choice)}`, { credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `${key}.csv`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatCell(value: Cell, kind: CellKind): string {
  if (value === null || value === undefined || value === "") return "—";
  if (kind === "money") return formatINR(Number(value));
  if (kind === "percent") return `${value}%`;
  if (kind === "number") return Number(value).toLocaleString("en-IN");
  if (kind === "date") return formatDate(String(value));
  return String(value);
}
