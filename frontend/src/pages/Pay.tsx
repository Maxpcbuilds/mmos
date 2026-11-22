import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { BadgeCheck, Building2, Check, ChevronDown, Copy, CreditCard, Info, Landmark, ShieldCheck, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, SimpleSelect, inputCls } from "@/components/fields";
import { apiGet, apiPost } from "@/lib/api";
import { errorMessage } from "@/lib/auth";
import { formatDate, formatINR } from "@/lib/format";
import { CLAIM_METHOD_LABEL, openInvoiceCheckout } from "@/lib/payments";
import type { ClaimIn, ClaimMethod, OrderOut, OrderVerifyIn, OrderVerifyOut, PayPageOut } from "@/lib/payments";
import { cn } from "@/lib/utils";

const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const METHODS = (Object.keys(CLAIM_METHOD_LABEL) as ClaimMethod[]).map((value) => ({ value, label: CLAIM_METHOD_LABEL[value] }));

function CopyButton({ value, label, testId }: { value: string; label: string; testId: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" data-testid={testId} aria-label={`Copy ${label}`}
      onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-neutral-300 px-2 py-1 text-xs text-neutral-700 hover:border-neutral-500 hover:text-neutral-900">
      {done ? <Check className="size-3 text-emerald-700" /> : <Copy className="size-3" />}{done ? "Copied" : "Copy"}
    </button>
  );
}

function UpiBlock({ upi, amount }: { upi: NonNullable<PayPageOut["upi"]>; amount: number }) {
  const [qr, setQr] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(upi.link, { margin: 1, width: 240, errorCorrectionLevel: "M" }).then((url) => live && setQr(url)).catch(() => live && setQr(""));
    return () => { live = false; };
  }, [upi.link]);
  return (
    <section className="rounded-2xl border border-neutral-200 p-4" data-testid="pay-upi">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-neutral-900"><Smartphone className="size-4 text-brand-700" /> Pay by UPI</h2>
      <div className="mt-3 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        {qr && <img src={qr} alt={`UPI QR code to pay ${formatINR(amount)} to ${upi.payee_name}`} className="size-44 shrink-0 rounded-xl bg-white p-2" data-testid="pay-upi-qr" />}
        <div className="flex min-w-0 flex-1 flex-col gap-3 text-sm">
          <p className="text-neutral-600">Scan with any UPI app (GPay, PhonePe, Paytm, BHIM…) — the amount is filled in for you. On this phone? Tap the button instead.</p>
          <a href={upi.link} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 font-medium text-on-fill hover:bg-brand-700" data-testid="pay-upi-app">
            <Smartphone className="size-4" /> Open UPI app · {formatINR(amount)}
          </a>
          <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-canvas px-3 py-2">
            <span className="min-w-0"><span className="block text-xs text-neutral-500">UPI ID · {upi.payee_name}</span><span className="block break-all tabular-nums text-neutral-900" data-testid="pay-upi-vpa">{upi.vpa}</span></span>
            <CopyButton value={upi.vpa} label="UPI ID" testId="pay-copy-vpa" />
          </div>
        </div>
      </div>
    </section>
  );
}

function BankBlock({ bank, number }: { bank: NonNullable<PayPageOut["bank"]>; number: string }) {
  const rows: [string, string, string][] = [["Account name", bank.account_name, "name"], ["Account number", bank.account_number, "account"], ["IFSC", bank.ifsc, "ifsc"]];
  return (
    <section className="rounded-2xl border border-neutral-200 p-4" data-testid="pay-bank">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-neutral-900"><Landmark className="size-4 text-brand-700" /> Bank transfer</h2>
      <p className="mt-0.5 text-xs text-neutral-500">NEFT, IMPS or RTGS{bank.bank_name && ` · ${bank.bank_name}`}</p>
      <dl className="mt-3 flex flex-col gap-2 text-sm">
        {rows.map(([label, value, key]) => (
          <div key={key} className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-canvas px-3 py-2">
            <div className="min-w-0"><dt className="text-xs text-neutral-500">{label}</dt><dd className="break-all tabular-nums text-neutral-900">{value}</dd></div>
            <CopyButton value={value} label={label} testId={`pay-copy-${key}`} />
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-neutral-500">Please mention <span className="tabular-nums text-neutral-700">{number}</span> as the payment reference.</p>
    </section>
  );
}

function ClaimForm({ token, page, onDone }: { token: string; page: PayPageOut; onDone: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ method: (page.upi ? "upi" : page.bank ? "bank_transfer" : "upi") as ClaimMethod, amount: (page.invoice.balance_paise / 100).toFixed(2), paid_on: istToday(), reference: "", note: "", website: "" });
  const [error, setError] = useState("");
  const send = useMutation({ mutationFn: (body: ClaimIn & { website: string }) => apiPost<{ message: string }>(`/pay/${token}/claim`, body), onSuccess: (r) => onDone(r.message) });
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const amount_paise = Math.round(Number(form.amount) * 100);
    if (!amount_paise || amount_paise < 100) return setError("Enter the amount you paid");
    if (amount_paise > page.invoice.balance_paise) return setError(`The balance due is ${formatINR(page.invoice.balance_paise)}`);
    setError("");
    send.mutate({ method: form.method, amount_paise, paid_on: form.paid_on, reference: form.reference.trim(), note: form.note.trim(), website: form.website });
  };
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center justify-between gap-3 rounded-2xl border border-neutral-200 p-4 text-left hover:border-neutral-400" data-testid="pay-claim-open">
        <span><span className="block text-sm font-semibold text-neutral-900">Already paid?</span><span className="block text-xs text-neutral-600">Tell {page.business.name} so they can confirm it.</span></span>
        <ChevronDown className="size-4 text-neutral-500" />
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="rounded-2xl border border-neutral-200 p-4" data-testid="pay-claim-form" noValidate>
      <h2 className="text-sm font-semibold text-neutral-900">I've paid</h2>
      <p className="mt-1 text-xs text-neutral-600">{page.business.name} will check their account and confirm. This doesn't mark the invoice paid by itself.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="How did you pay?" htmlFor="claim-method"><SimpleSelect id="claim-method" value={form.method} onChange={(v) => set("method")(v)} options={METHODS} testId="pay-claim-method" /></Field>
        <Field label="Amount paid (₹)" htmlFor="claim-amount"><input id="claim-amount" inputMode="decimal" value={form.amount} onChange={(e) => set("amount")(e.target.value)} className={inputCls} data-testid="pay-claim-amount" /></Field>
        <Field label="Date paid" htmlFor="claim-date"><input id="claim-date" type="date" max={istToday()} value={form.paid_on} onChange={(e) => set("paid_on")(e.target.value)} className={cn(inputCls, "[color-scheme:dark]")} data-testid="pay-claim-date" /></Field>
        <Field label="UTR / reference (optional)" htmlFor="claim-ref"><input id="claim-ref" value={form.reference} maxLength={40} onChange={(e) => set("reference")(e.target.value)} className={cn(inputCls, "tabular-nums")} placeholder="e.g. 431298765412" data-testid="pay-claim-reference" /></Field>
        <Field label="Note (optional)" htmlFor="claim-note" className="sm:col-span-2"><input id="claim-note" value={form.note} maxLength={240} onChange={(e) => set("note")(e.target.value)} className={inputCls} data-testid="pay-claim-note" /></Field>
        {/* Hidden from people; bots that fill every field are rejected by the server. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={(e) => set("website")(e.target.value)} className="absolute -left-[9999px] h-0 w-0 opacity-0" />
      </div>
      {(error || send.isError) && <p className="mt-3 text-xs text-red-700" data-testid="pay-claim-error">{error || errorMessage(send.error)}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="submit" disabled={send.isPending} className="bg-emerald-600 text-on-fill hover:bg-emerald-700" data-testid="pay-claim-submit">{send.isPending ? "Sending…" : `Tell ${page.business.name}`}</Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}

function SimulatedPay({ order, onDone, onCancel }: { order: OrderOut | null; onDone: (r: OrderVerifyIn) => void; onCancel: () => void }) {
  return (
    <Dialog open={!!order} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="border-amber-500/40 bg-sunken" data-testid="pay-simulated">
        <DialogHeader>
          <DialogTitle className="text-neutral-950">Simulated online payment (local preview)</DialogTitle>
          <DialogDescription>No real payment provider is connected here. In production this is Razorpay's secure window for UPI, cards and net banking.</DialogDescription>
        </DialogHeader>
        {order && <p className="text-sm text-neutral-700">{order.description} · <b className="text-neutral-900">{formatINR(order.amount_paise)}</b> to {order.business_name}</p>}
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button className="bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="pay-simulated-confirm"
            onClick={() => order && onDone({ razorpay_order_id: order.order_id, razorpay_payment_id: `pay_sim_${order.order_id.slice(-12)}`, razorpay_signature: "simulated" })}>
            Pay {order ? formatINR(order.amount_paise) : ""} (simulated)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Pay() {
  const { token = "" } = useParams();
  const qc = useQueryClient();
  const validToken = /^[A-Za-z0-9_-]{16,64}$/.test(token);
  const page = useQuery({ queryKey: ["pay", token], queryFn: () => apiGet<PayPageOut>(`/pay/${token}`), enabled: validToken, retry: false });
  const [notice, setNotice] = useState<{ tone: "ok" | "info" | "error"; text: string } | null>(null);
  const [simulated, setSimulated] = useState<OrderOut | null>(null);
  const [showLines, setShowLines] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["pay", token] });

  const verify = useMutation({
    mutationFn: (body: OrderVerifyIn) => apiPost<OrderVerifyOut>(`/pay/${token}/verify`, body),
    onSuccess: (r) => { setNotice({ tone: r.status === "paid" ? "ok" : "info", text: r.message }); refresh(); },
    onError: (e) => setNotice({ tone: "error", text: errorMessage(e) }),
  });
  const payNow = useMutation({
    mutationFn: () => apiPost<OrderOut>(`/pay/${token}/order`),
    onSuccess: async (order) => {
      if (order.mode === "simulated") return setSimulated(order);
      try {
        const response = await openInvoiceCheckout(order);
        if (response) verify.mutate(response);
      } catch (e) {
        setNotice({ tone: "error", text: errorMessage(e) });
      }
    },
    onError: (e) => setNotice({ tone: "error", text: errorMessage(e) }),
  });

  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    document.head.appendChild(robots);
    return () => { robots.remove(); };
  }, []);

  const data = page.data;
  const inv = data?.invoice;
  const paid = !!inv && inv.balance_paise <= 0;

  return (
    <div className="min-h-screen bg-app px-4 py-8 sm:py-12">
      <main className="mx-auto flex w-full max-w-xl flex-col gap-4" data-testid="pay-page">
        {!validToken || page.isError ? (
          <div className="rounded-2xl border border-neutral-200 bg-sunken p-6 text-sm text-neutral-700" data-testid="pay-invalid">
            This payment link isn't valid. Please check the link in your email, or contact the business that sent it.
          </div>
        ) : !data || !inv ? (
          <div className="rounded-2xl border border-neutral-200 bg-sunken p-6 text-sm text-neutral-600">Loading invoice…</div>
        ) : (
          <>
            <header className="rounded-2xl border border-neutral-200 bg-sunken p-5">
              <p className="flex items-center gap-2 text-sm text-neutral-600"><Building2 className="size-4" />{data.business.name}{data.business.city && <span className="text-neutral-500">· {data.business.city}</span>}</p>
              <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="tabular-nums text-xs text-neutral-500">Invoice {inv.number} · for {inv.customer_name}</p>
                  <p className="mt-1 text-3xl font-semibold text-neutral-900" data-testid="pay-amount">{paid ? formatINR(inv.total_paise) : formatINR(inv.balance_paise)}</p>
                  <p className="mt-1 text-xs text-neutral-600">{paid ? "Paid in full" : inv.paid_paise > 0 ? `Balance due · ${formatINR(inv.paid_paise)} already paid` : "Amount due"} · Due {formatDate(inv.due_date)}</p>
                </div>
                <span className={cn("rounded-full border px-2.5 py-1 text-xs", paid ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700" : inv.status === "overdue" ? "border-red-500/40 bg-red-500/10 text-red-700" : "border-brand-500/30 bg-brand-500/10 text-brand-700")} data-testid="pay-status">
                  {paid ? "Paid" : inv.status === "overdue" ? "Overdue" : "Due"}
                </span>
              </div>
              <button type="button" onClick={() => setShowLines((v) => !v)} className="mt-3 inline-flex items-center gap-1 text-xs text-brand-700 hover:text-brand-800" aria-expanded={showLines} data-testid="pay-lines-toggle">
                <ChevronDown className={cn("size-3.5 transition-transform", showLines && "rotate-180")} /> {showLines ? "Hide" : "Show"} invoice details
              </button>
              {showLines && (
                <ul className="mt-2 divide-y divide-neutral-200 rounded-lg border border-neutral-200 text-sm" data-testid="pay-lines">
                  {inv.lines.map((line, i) => <li key={i} className="flex justify-between gap-3 px-3 py-2"><span className="min-w-0 text-neutral-700">{line.description}{line.qty > 1 && ` × ${line.qty}`}</span><span className="shrink-0 tabular-nums text-neutral-800">{formatINR(line.amount_paise)}</span></li>)}
                  <li className="flex justify-between px-3 py-2 text-neutral-900"><span>Total (incl. GST, rounded)</span><span className="tabular-nums">{formatINR(inv.total_paise)}</span></li>
                  <li className="px-3 py-2 text-xs text-neutral-500">Issued {formatDate(inv.issue_date)}{data.business.gstin && ` · GSTIN ${data.business.gstin}`}</li>
                </ul>
              )}
            </header>

            {notice && (
              <p role="status" className={cn("rounded-xl border p-3 text-sm", notice.tone === "ok" ? "border-emerald-500/40 bg-emerald-500/[0.08] text-emerald-900" : notice.tone === "info" ? "border-brand-500/40 bg-brand-500/[0.08] text-brand-900" : "border-red-500/40 bg-red-500/[0.08] text-red-900")} data-testid="pay-notice">
                {notice.text}
              </p>
            )}

            {paid ? (
              <div className="flex items-center gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-5 text-sm text-emerald-900" data-testid="pay-paid">
                <BadgeCheck className="size-6 shrink-0 text-emerald-700" />
                <p>This invoice is fully paid{inv.last_paid_on ? ` (last payment ${formatDate(inv.last_paid_on)})` : ""}. Thank you!</p>
              </div>
            ) : (
              <>
                {data.claim_pending && (
                  <p className="flex gap-2 rounded-xl border border-brand-500/30 bg-brand-500/[0.06] p-3 text-sm text-brand-900" data-testid="pay-claim-pending">
                    <Info className="mt-0.5 size-4 shrink-0" /> You told {data.business.name} you paid{data.claim_amount_paise ? ` ${formatINR(data.claim_amount_paise)}` : ""}. They'll confirm once they see it — no need to pay again.
                  </p>
                )}
                {data.online && (
                  <section className="rounded-2xl border border-brand-500/30 bg-brand-500/[0.05] p-4" data-testid="pay-online">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-neutral-900"><CreditCard className="size-4 text-brand-700" /> Pay online</h2>
                    <p className="mt-1 text-xs text-neutral-600">UPI, cards or net banking through Razorpay. {data.business.name} sees it straight away.</p>
                    <Button className="mt-3 h-11 w-full gap-2 bg-brand-600 text-on-fill hover:bg-brand-700 sm:w-auto" disabled={payNow.isPending || verify.isPending} onClick={() => { setNotice(null); payNow.mutate(); }} data-testid="pay-online-button">
                      {payNow.isPending || verify.isPending ? "Opening…" : `Pay ${formatINR(inv.balance_paise)} now`}
                    </Button>
                  </section>
                )}
                {data.upi && <UpiBlock upi={data.upi} amount={inv.balance_paise} />}
                {data.bank && <BankBlock bank={data.bank} number={inv.number} />}
                {data.how_to_pay_missing && (
                  <p className="rounded-2xl border border-neutral-200 p-4 text-sm text-neutral-700" data-testid="pay-no-methods">{data.business.name} hasn't added payment details here yet. Please pay the way you usually do, then let them know below.</p>
                )}
                <ClaimForm token={token} page={data} onDone={(message) => { setNotice({ tone: "ok", text: message }); refresh(); }} />
              </>
            )}

            <p className="flex items-start gap-2 px-1 text-xs leading-relaxed text-neutral-500" data-testid="pay-safety">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" /> Payment page for {data.business.name}, powered by MAXIMUMOS. Never share your UPI PIN, card PIN or OTP with anyone. This page never asks for them.
            </p>
          </>
        )}
      </main>
      <SimulatedPay order={simulated} onCancel={() => setSimulated(null)} onDone={(r) => { setSimulated(null); verify.mutate(r); }} />
    </div>
  );
}
