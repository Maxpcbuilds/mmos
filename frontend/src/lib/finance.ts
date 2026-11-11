// Mirrors backend/models/finance.py — financial values are integer paise throughout.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";

export type InvoiceStatus = "draft" | "sent" | "partial" | "paid" | "overdue";
export type PaymentMethod = "upi" | "bank_transfer" | "card" | "cash";
export type ExpenseMethod = "UPI" | "Bank transfer" | "Card" | "Cash";

export interface InvoiceLineIn { description: string; sac: string; qty: number; rate_paise: number; gst_rate: number; }
export interface InvoiceLineOut extends InvoiceLineIn { taxable_paise: number; tax_paise: number; }
export interface PaymentOut { id: string; amount_paise: number; method: PaymentMethod; received_on: string; note: string; }
export interface InvoiceOut {
  id: string; customer_id: string; customer_name: string; customer_gstin: string | null; customer_state_code: string;
  number: string; seller_gstin: string | null; fy: string; issue_date: string; due_date: string; status: InvoiceStatus;
  intra_state: boolean; gst_enabled: boolean; lines: InvoiceLineOut[]; subtotal_paise: number; cgst_paise: number;
  sgst_paise: number; igst_paise: number; round_off_paise: number; total_paise: number; paid_paise: number;
  payments: PaymentOut[]; currency: "INR"; created_at: string; updated_at: string;
}
export interface InvoiceCreateIn { customer_id: string; issue_date: string; due_date: string; lines: InvoiceLineIn[]; }
export interface PaymentIn { amount_paise: number; method: PaymentMethod; received_on: string; note: string; }
export interface ExpenseIn { date: string; category: string; vendor: string; amount_paise: number; gst_paise: number; method: ExpenseMethod; note: string; }
export interface ExpenseOut extends ExpenseIn { id: string; created_at: string; updated_at: string; }
export interface FinanceSummary {
  billed_paise: number; collected_paise: number; outstanding_paise: number; overdue_paise: number; expenses_paise: number;
  net_cash_paise: number; output_gst_paise: number; input_gst_paise: number; currency: "INR"; as_of: string;
}

export const FINANCE_KEY = ["finance"] as const;

function useFinanceQuery<T>(name: string, path: string) {
  const me = useMe().data;
  return useQuery({
    queryKey: [...FINANCE_KEY, name, me?.user.id, me?.organization.id],
    queryFn: () => apiGet<T>(path),
    enabled: !!me && me.user.role !== "staff",
  });
}

export const useInvoices = () => useFinanceQuery<InvoiceOut[]>("invoices", "/finance/invoices");
export const useExpenses = () => useFinanceQuery<ExpenseOut[]>("expenses", "/finance/expenses");
export const useFinanceSummary = () => useFinanceQuery<FinanceSummary>("summary", "/finance/summary");