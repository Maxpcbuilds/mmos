// Mirrors backend/models/finance.py — financial values are integer paise throughout.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";

export type InvoiceStatus = "draft" | "sent" | "partial" | "paid" | "overdue";
export type ManualPaymentMethod = "upi" | "bank_transfer" | "card" | "cash";
export type PaymentMethod = ManualPaymentMethod | "online";
export type PaymentSource = "manual" | "claim" | "online";
export type ExpenseMethod = "UPI" | "Bank transfer" | "Card" | "Cash" | "Auto-deducted";

export interface InvoiceLineIn { description: string; sac: string; qty: number; rate_paise: number; gst_rate: number; }
export interface InvoiceLineOut extends InvoiceLineIn { taxable_paise: number; tax_paise: number; }
export interface PaymentOut { id: string; amount_paise: number; method: PaymentMethod; received_on: string; note: string; source: PaymentSource; }
export type ReminderChannel = "whatsapp" | "email" | "phone" | "sms" | "other";
export type ReminderTone = "friendly" | "firm";
export interface ReminderLogOut { id: string; sent_on: string; channel: ReminderChannel; note: string; by_user_id: string; at: string; }
export interface InvoiceOut {
  id: string; customer_id: string; customer_name: string; customer_gstin: string | null; customer_state_code: string;
  number: string; seller_gstin: string | null; fy: string; issue_date: string; due_date: string; status: InvoiceStatus;
  intra_state: boolean; gst_enabled: boolean; lines: InvoiceLineOut[]; subtotal_paise: number; cgst_paise: number;
  sgst_paise: number; igst_paise: number; round_off_paise: number; total_paise: number; paid_paise: number;
  payments: PaymentOut[]; reminders: ReminderLogOut[]; reminder_dates: string[]; pay_url: string | null; currency: "INR"; created_at: string; updated_at: string;
}
export interface ReminderItem {
  invoice_id: string; number: string; customer_id: string; customer_name: string; contact_person: string; phone: string; email: string;
  issue_date: string; due_date: string; status: InvoiceStatus; bucket: "overdue" | "due_soon"; days_overdue: number;
  total_paise: number; balance_paise: number; reminder_count: number; last_reminder_on: string | null; last_reminder_channel: ReminderChannel | null;
  /** The newest reminder email MAXIMUMOS hasn't delivered: still queued, failed or skipped, with the reason. */
  email_status: "queued" | "failed" | "skipped" | null; email_note: string | null;
}
export interface ReminderQueue {
  as_of: string; due_soon_window_days: number; overdue_count: number; overdue_paise: number;
  due_soon_count: number; due_soon_paise: number; items: ReminderItem[];
}
export interface ReminderLogIn { channel: ReminderChannel; note: string; }
export interface ReminderEmailIn { text: string; }
export interface ReminderEmailOut { to: string; status: "queued"; message: string; }
export interface ReminderDraftIn { tone: ReminderTone; }
export interface ReminderDraftOut { text: string; source: "ai" | "template"; notice: string | null; model: string | null; pay_url: string | null; }
export interface InvoiceCreateIn { customer_id: string; issue_date: string; due_date: string; lines: InvoiceLineIn[]; reminder_dates?: string[]; }
export interface PaymentIn { amount_paise: number; method: ManualPaymentMethod; received_on: string; note: string; }
export interface ExpenseIn { date: string; category: string; vendor: string; amount_paise: number; gst_paise: number; method: ExpenseMethod; note: string; }
export interface ExpenseOut extends ExpenseIn { id: string; created_at: string; updated_at: string; source: "manual" | "online"; }
export interface FinanceSummary {
  billed_paise: number; collected_paise: number; outstanding_paise: number; overdue_paise: number; expenses_paise: number;
  net_cash_paise: number; output_gst_paise: number; input_gst_paise: number; currency: "INR"; as_of: string;
}

export const FINANCE_KEY = ["finance"] as const;
/** Counter sales: an invoice to "Walk-in customer" has no saved customer behind it, so it isn't counted toward the
 * plan's customer limit and never gets payment reminders (backend/lib/receivables.py WALK_IN_ID). */
export const WALK_IN_ID = "walk-in";

function useFinanceQuery<T>(name: string, path: string, refetchInterval?: (data: T | undefined) => number | false) {
  const me = useMe().data;
  return useQuery({
    queryKey: [...FINANCE_KEY, name, me?.user.id, me?.organization.id],
    queryFn: () => apiGet<T>(path),
    enabled: !!me && me.user.role !== "staff",
    refetchInterval: refetchInterval ? (query) => refetchInterval(query.state.data) : undefined,
  });
}

export const useInvoices = () => useFinanceQuery<InvoiceOut[]>("invoices", "/finance/invoices");
export const useExpenses = () => useFinanceQuery<ExpenseOut[]>("expenses", "/finance/expenses");
export const useFinanceSummary = () => useFinanceQuery<FinanceSummary>("summary", "/finance/summary");
// While an "Email it now" reminder waits in the outbox (sent within a minute), check back so the row updates by itself.
export const useReminderQueue = () =>
  useFinanceQuery<ReminderQueue>("reminders", "/finance/reminders", (data) => (data?.items.some((item) => item.email_status === "queued") ? 15_000 : false));