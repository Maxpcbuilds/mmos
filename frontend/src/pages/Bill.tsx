import { useEffect } from "react";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage, useMe } from "@/lib/auth";
import { useBill } from "@/lib/billing";
import type { BillParty } from "@/lib/billing";
import { formatDate, formatINR } from "@/lib/format";

/** A bill MAXIMUMOS issued to this business (receipt / GST tax invoice / credit note). Printable; "Save as PDF" from the print dialog. */
export default function Bill() {
  const { id } = useParams();
  const me = useMe();
  const { data: bill, isPending, isError, error } = useBill(id);

  useEffect(() => { document.title = bill ? `${bill.title} ${bill.number} · MAXIMUMOS` : "Bill · MAXIMUMOS"; }, [bill]);

  if (me.isPending || (isPending && !isError)) return <Shell><p className="text-sm text-neutral-500">Loading bill…</p></Shell>;
  if (isError || !bill) return <Shell><p className="text-sm text-red-600" data-testid="bill-error">{errorMessage(error, "Bill not found.")}</p></Shell>;

  const tax = bill.cgst_paise + bill.sgst_paise + bill.igst_paise;
  const credit = bill.kind === "credit_note";
  return (
    <Shell>
      <article className="rounded-xl border border-neutral-200 bg-white p-6 text-neutral-900 shadow-sm sm:p-10 print:border-0 print:p-0 print:shadow-none" data-testid="bill-document">
        <header className="flex flex-wrap items-start justify-between gap-6 border-b border-neutral-200 pb-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-neutral-500">{bill.tax_invoice ? "Original for recipient" : "MAXIMUMOS subscription"}</p>
            <h1 className="mt-1 text-2xl font-bold" data-testid="bill-title">{bill.title}</h1>
            <p className="mt-1 tabular-nums text-sm text-neutral-600" data-testid="bill-number">{bill.number}</p>
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="text-neutral-500">Date</dt><dd className="tabular-nums">{formatDate(bill.issue_date)}</dd>
            {bill.original_number && <><dt className="text-neutral-500">Against</dt><dd className="tabular-nums">{bill.original_number}</dd></>}
            {bill.payment_id && <><dt className="text-neutral-500">Payment ref.</dt><dd className="tabular-nums text-xs">{bill.payment_id}</dd></>}
            {bill.sac && <><dt className="text-neutral-500">SAC</dt><dd className="tabular-nums">{bill.sac}</dd></>}
          </dl>
        </header>

        <section className="grid gap-6 border-b border-neutral-200 py-6 sm:grid-cols-2">
          <Party heading="From" party={bill.seller} name={bill.seller.legal_name} />
          <Party heading={credit ? "Refunded to" : "Billed to"} party={bill.buyer} name={bill.buyer.name} />
        </section>

        <section className="py-6">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead><tr className="border-b border-neutral-200 text-left text-xs uppercase tracking-wide text-neutral-500"><th className="py-2 font-medium">Description</th><th className="py-2 text-right font-medium">Amount</th></tr></thead>
              <tbody>
                <tr className="border-b border-neutral-100">
                  <td className="py-3 pr-4">
                    <p className="font-medium">{bill.description}</p>
                  </td>
                  <td className="py-3 text-right tabular-nums">{formatINR(bill.taxable_paise)}</td>
                </tr>
                {bill.tax_invoice && bill.cgst_paise > 0 && <TaxRow label={`CGST @ ${bill.rate_pct / 2}%`} paise={bill.cgst_paise} />}
                {bill.tax_invoice && bill.sgst_paise > 0 && <TaxRow label={`SGST @ ${bill.rate_pct / 2}%`} paise={bill.sgst_paise} />}
                {bill.tax_invoice && bill.igst_paise > 0 && <TaxRow label={`IGST @ ${bill.rate_pct}%`} paise={bill.igst_paise} />}
              </tbody>
              <tfoot>
                <tr><td className="pt-4 text-right font-semibold">{credit ? "Total refunded" : "Total paid"}</td><td className="pt-4 text-right tabular-nums text-lg font-bold" data-testid="bill-total">{formatINR(bill.total_paise)}</td></tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-3 text-xs text-neutral-600" data-testid="bill-words">{bill.amount_words}</p>
          {bill.tax_invoice && <p className="mt-1 text-xs text-neutral-500">Place of supply: {bill.buyer.state_name || bill.seller.state_name} · {bill.intra_state ? "Intra-state (CGST + SGST)" : "Inter-state (IGST)"} · Tax {formatINR(tax)}</p>}
        </section>

        <footer className="border-t border-neutral-200 pt-4 text-xs leading-relaxed text-neutral-500">
          {bill.tax_invoice ? "This is a computer-generated GST document and needs no signature." : "This is a computer-generated receipt for your MAXIMUMOS subscription payment and needs no signature."}
          {" "}Paid through Razorpay autopay. This amount is also recorded in your MAXIMUMOS expenses.
        </footer>
      </article>
    </Shell>
  );
}

function Party({ heading, party, name }: { heading: string; party: BillParty; name?: string | null }) {
  return (
    <div className="text-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{heading}</p>
      <p className="mt-1 font-semibold">{name || party.trade_name}</p>
      {party.trade_name && party.trade_name !== name && <p className="text-neutral-600">{party.trade_name}</p>}
      {party.address && <p className="text-neutral-600">{party.address}</p>}
      {party.state_name && <p className="text-neutral-600">{party.state_name}{party.state_code ? ` (${party.state_code})` : ""}</p>}
      {party.gstin && <p className="tabular-nums text-neutral-700">GSTIN {party.gstin}</p>}
    </div>
  );
}

function TaxRow({ label, paise }: { label: string; paise: number }) {
  return <tr className="border-b border-neutral-100"><td className="py-2 pr-4 text-neutral-600">{label}</td><td className="py-2 text-right tabular-nums">{formatINR(paise)}</td></tr>;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-neutral-100 px-4 py-6 print:bg-white print:p-0">
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <Link to="/app/settings?tab=billing" className="inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-neutral-900" data-testid="bill-back"><ArrowLeft className="size-4" /> Plan & billing</Link>
          <Button size="sm" onClick={() => window.print()} className="gap-1.5" data-testid="bill-print"><Printer className="size-4" /> Print / Save as PDF</Button>
        </div>
        {children}
      </div>
    </div>
  );
}
