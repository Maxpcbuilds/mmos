import { Link } from "react-router-dom";
import { FileText, ReceiptText } from "lucide-react";
import { Panel, PanelTitle } from "@/components/common";
import { useBills } from "@/lib/billing";
import type { SubscriptionOut, UsageKey } from "@/lib/billing";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { msg, useT } from "@/lib/i18n";

const USAGE_ROWS: { key: UsageKey; label: string }[] = [
  { key: "users", label: msg("Team members (incl. pending invites)") },
  { key: "customers", label: msg("Customers") },
  { key: "invoices_per_month", label: msg("Invoices this month") },
  { key: "ai_requests_per_month", label: msg("AI requests this month") },
];

/** Used vs allowed on the current plan. Going over after a downgrade never removes anything; it only pauses adding more. */
export function UsagePanel({ sub }: { sub: SubscriptionOut }) {
  const { t } = useT();
  return (
    <Panel testId="billing-usage">
      <PanelTitle title={t("Usage on your plan")} sub={`${t("{plan} plan", { plan: sub.plan_name })} · ${t("counts update as you work")}`} />
      <div className="grid gap-4 sm:grid-cols-2">
        {USAGE_ROWS.map(({ key, label }) => {
          const row = sub.usage[key];
          if (!row) return null;
          const pct = row.limit ? Math.min(100, Math.round((row.used / Math.max(row.limit, 1)) * 100)) : 0;
          const full = row.limit != null && row.used >= row.limit;
          return (
            <div key={key} data-testid={`usage-${key}`}>
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="text-neutral-700">{t(label)}</span>
                <span className={cn("tabular-nums", full ? "text-amber-800" : "text-neutral-900")} data-testid={`usage-${key}-value`}>
                  {row.used.toLocaleString("en-IN")} / {row.limit == null ? t("Unlimited") : row.limit.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-neutral-200">
                <div className={cn("h-full rounded-full", full ? "bg-amber-600" : "bg-brand-600")} style={{ width: row.limit == null ? "4%" : `${Math.max(pct, row.used ? 3 : 0)}%` }} />
              </div>
              {full && <p className="mt-1 text-xs text-amber-800/90">{t("Limit reached — existing records stay; upgrade to add more.")}</p>}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

/** Receipts / GST invoices MAXIMUMOS issued for this business's subscription, and refund notes. */
export function BillsPanel({ enabled }: { enabled: boolean }) {
  const { t } = useT();
  const { data: bills, isPending, isError } = useBills(enabled);
  if (!enabled) return null;
  return (
    <Panel testId="billing-bills">
      <PanelTitle title={t("Bills & receipts")} sub={t("One for every subscription payment or refund · also added to your expenses automatically")} />
      {isPending && <p className="text-sm text-neutral-500">{t("Loading bills…")}</p>}
      {isError && <p className="text-sm text-red-700">{t("Couldn't load bills. Please refresh.")}</p>}
      {bills && bills.length === 0 && (
        <p className="flex items-center gap-2 rounded-xl border border-dashed border-neutral-200 p-4 text-sm text-neutral-600" data-testid="billing-bills-empty">
          <ReceiptText className="size-4 text-neutral-500" /> {t("Your first bill appears here after your first subscription payment.")}
        </p>
      )}
      {bills && bills.length > 0 && (
        <ul className="divide-y divide-neutral-200/80">
          {bills.map((bill) => (
            <li key={bill.id}>
              <Link to={`/app/bills/${bill.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm hover:text-neutral-900" data-testid={`bill-row-${bill.number}`}>
                <span className="flex items-center gap-2 text-neutral-800">
                  <FileText className={cn("size-4", bill.kind === "credit_note" ? "text-emerald-700" : "text-brand-700")} />
                  <span>{t(bill.title)} <span className="tabular-nums text-neutral-600">{bill.number}</span></span>
                  {bill.plan_name && <span className="text-neutral-500">· {bill.plan_name}</span>}
                </span>
                <span className="flex items-center gap-3">
                  <span className="tabular-nums text-xs text-neutral-500">{formatDate(bill.issue_date)}</span>
                  <span className={cn("tabular-nums", bill.kind === "credit_note" ? "text-emerald-800" : "text-neutral-900")}>{bill.kind === "credit_note" ? "−" : ""}{formatINR(bill.total_paise)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
