// Mirrors backend/models/analytics.py — keep in sync by hand. All money is integer paise.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";
import type { Segment } from "./customers";
import { FINANCE_KEY } from "./finance";

export interface MonthPoint {
  month: string; billed_paise: number; collected_paise: number; expenses_paise: number;
  previous_year_billed_paise: number; new_customers: number; partial: boolean;
}
export interface AnalyticsKpis {
  fy_label: string; billed_fy_paise: number; billed_prev_fy_same_period_paise: number; growth_pct: number | null;
  avg_monthly_billed_paise: number | null; completed_months: number; window_billed_paise: number; window_collected_paise: number;
  collection_rate_pct: number | null; avg_invoice_paise: number | null; active_customers: number; leads: number;
  avg_days_to_pay: number | null; paid_invoices: number;
}
export interface TopCustomer { customer_id: string; name: string; billed_paise: number; outstanding_paise: number; invoices: number; last_invoice_date: string; }
export interface ServiceRow { name: string; taxable_paise: number; lines: number; share_pct: number; }
export interface LeadSourceRow { source: string; customers: number; paying: number; conversion_pct: number; }
export interface AnalyticsSummary {
  as_of: string; months: MonthPoint[]; kpis: AnalyticsKpis; top_customers: TopCustomer[]; services: ServiceRow[];
  lead_sources: LeadSourceRow[]; segments: Record<Segment, number>; full: boolean; currency: "INR";
}
export interface ForecastOut {
  status: "ok" | "insufficient_data"; message: string | null; as_of: string;
  history: { month: string; billed_paise: number }[];
  forecast: { month: string; expected_paise: number; low_paise: number; high_paise: number }[];
  method: { key: string; name: string; description: string } | null;
  backtest: { months_tested: number; model_mae_paise: number; baseline_mae_paise: number; improvement_pct: number } | null;
  candidates: { key: string; name: string; mae_paise: number }[];
}
export interface AtRiskCustomer {
  customer_id: string; name: string; segment: Segment; risk: "high" | "medium"; reasons: string[]; overdue_paise: number;
  last_invoice_date: string | null; days_since_last_invoice: number | null; next_follow_up: string | null;
}

// Nested under the finance key so every invoice, payment and expense mutation (which invalidates
// FINANCE_KEY) also refreshes analytics.
export const ANALYTICS_KEY = [...FINANCE_KEY, "analytics"] as const;

function useAnalyticsQuery<T>(name: string, path: string, allowed = true) {
  const me = useMe().data;
  return useQuery({
    queryKey: [...ANALYTICS_KEY, name, me?.user.id, me?.organization.id],
    queryFn: () => apiGet<T>(path),
    enabled: !!me && me.user.role !== "staff" && allowed,
  });
}

/** The 6-month summary (Overview) works on every plan; the 12-month view, forecast and at-risk need Sales analytics. */
export const useAnalyticsSummary = (months: 6 | 12, allowed = true) => useAnalyticsQuery<AnalyticsSummary>(`summary-${months}`, `/analytics/summary?months=${months}`, months === 6 || allowed);
export const useForecast = (allowed = true) => useAnalyticsQuery<ForecastOut>("forecast", "/analytics/forecast", allowed);
export const useAtRisk = (allowed = true) => useAnalyticsQuery<AtRiskCustomer[]>("at-risk", "/analytics/at-risk", allowed);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11" → "Nov 26" (compact chart label) or "Nov 2026" (long). */
export function monthLabel(key: string, long = false): string {
  const [year, month] = key.split("-");
  return `${MONTHS[Number(month) - 1]} ${long ? year : year.slice(2)}`;
}
