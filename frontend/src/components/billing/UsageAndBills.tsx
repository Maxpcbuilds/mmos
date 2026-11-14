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
                <span className="text-neutral-300">{t(label)}</span>
                <span className={cn("font-mono", full ? "text-amber-200" : "text-neutral-100")} data-testid={`usage-${key}-value`}>
                  {row.used.toLocaleString("en-IN")} / {row.limit == null ? t("Unlimited") : row.limit.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-neutral-800">
                <div className={cn("h-full rounded-full", full ? "bg-amber-400" : "bg-mint-400")} style={{ width: row.limit == null ? "4%" : `${Math.max(pct, row.used ? 3 : 0)}%` }} />
              </div>
              {full && <p className="mt-1 text-[11px] text-amber-200/90">{t("Limit reached — existing records stay; upgrade to add more.")}</p>}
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
      {isError && <p className="text-sm text-red-300">{t("Couldn't load bills. Please refresh.")}</p>}
      {bills && bills.length === 0 && (
        <p className="flex items-center gap-2 rounded-xl border border-dashed border-neutral-800 p-4 text-sm text-neutral-400" data-testid="billing-bills-empty">
          <ReceiptText className="size-4 text-neutral-500" /> {t("Your first bill appears here after your first subscription payment.")}
        </p>
      )}
      {bills && bills.length > 0 && (
        <ul className="divide-y divide-neutral-800/80">
          {bills.map((bill) => (
            <li key={bill.id}>
              <Link to={`/app/bills/${bill.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm hover:text-white" data-testid={`bill-row-${bill.number}`}>
                <span className="flex items-center gap-2 text-neutral-200">
                  <FileText className={cn("size-4", bill.kind === "credit_note" ? "text-emerald-300" : "text-mint-300")} />
                  <span>{t(bill.title)} <span className="font-mono text-neutral-400">{bill.number}</span></span>
                  {bill.plan_name && <span className="text-neutral-500">· {bill.plan_name}</span>}
                </span>
                <span className="flex items-center gap-3">
                  <span className="font-mono text-[11px] text-neutral-500">{formatDate(bill.issue_date)}</span>
                  <span className={cn("font-mono", bill.kind === "credit_note" ? "text-emerald-200" : "text-neutral-100")}>{bill.kind === "credit_note" ? "−" : ""}{formatINR(bill.total_paise)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
