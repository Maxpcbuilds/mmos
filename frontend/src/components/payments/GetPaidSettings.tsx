import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BadgeCheck, CreditCard, Info, Landmark, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Panel, PanelTitle } from "@/components/common";
import { Field, SimpleSelect, indianStates, inputCls } from "@/components/fields";
import { apiPost, apiPut } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { ONLINE_STATUS_LABEL, usePaymentSettings, usePaymentsKey } from "@/lib/payments";
import type { OnlineSignupIn, PaymentSettingsIn, PaymentSettingsOut, RouteBusinessType } from "@/lib/payments";
import { cn } from "@/lib/utils";

const BUSINESS_TYPES: { value: RouteBusinessType; label: string }[] = [
  { value: "proprietorship", label: "Sole proprietorship" }, { value: "individual", label: "Individual / freelancer" },
  { value: "partnership", label: "Partnership" }, { value: "llp", label: "LLP" },
  { value: "private_limited", label: "Private limited company" }, { value: "public_limited", label: "Public limited company" },
];

function HowCustomersPay({ settings }: { settings: PaymentSettingsOut }) {
  const qc = useQueryClient();
  const scope = usePaymentsKey();
  const [form, setForm] = useState<PaymentSettingsIn>({
    upi_id: settings.upi_id, payee_name: settings.payee_name, show_bank: settings.show_bank, bank_account_name: settings.bank_account_name,
    bank_account_number: settings.bank_account_number, bank_ifsc: settings.bank_ifsc, bank_name: settings.bank_name,
  });
  const save = useMutation({
    mutationFn: (body: PaymentSettingsIn) => apiPut<PaymentSettingsOut>("/payments/settings", body),
    onSuccess: (data) => { qc.setQueryData([...scope, "settings"], data); toast.success("Payment details saved", { description: "Every invoice's payment page now shows them." }); },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const set = (key: keyof PaymentSettingsIn) => (value: string | boolean) => setForm((f) => ({ ...f, [key]: value }));
  const disabled = !settings.can_edit;
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(form); };
  return (
    <Panel testId="get-paid-details">
      <PanelTitle title="How customers pay you" sub="Shown on each invoice's payment page, linked from every reminder. Free on every plan." />
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <div>
          <p className="mb-2 flex items-center gap-2 text-sm font-medium text-neutral-800"><Smartphone className="size-4 text-brand-700" /> UPI (recommended)</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Business UPI ID" htmlFor="upi-id" hint="Customers get a QR code and a 'Pay with UPI app' button with the amount filled in.">
              <input id="upi-id" value={form.upi_id} onChange={(e) => set("upi_id")(e.target.value)} disabled={disabled} className={cn(inputCls, "tabular-nums")} placeholder="yourbusiness@okhdfcbank" data-testid="get-paid-upi" />
            </Field>
            <Field label="Name customers see" htmlFor="payee-name">
              <input id="payee-name" value={form.payee_name} onChange={(e) => set("payee_name")(e.target.value)} disabled={disabled} className={inputCls} placeholder="Your business name" data-testid="get-paid-payee" />
            </Field>
          </div>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm font-medium text-neutral-800"><Landmark className="size-4 text-brand-700" /> Bank transfer</p>
            <label className="flex items-center gap-2 text-xs text-neutral-600">
              Show on payment page
              <Switch checked={form.show_bank} onCheckedChange={(v: boolean) => set("show_bank")(v)} disabled={disabled} data-testid="get-paid-show-bank" aria-label="Show bank details on the payment page" />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Account name" htmlFor="bank-name"><input id="bank-name" value={form.bank_account_name} onChange={(e) => set("bank_account_name")(e.target.value)} disabled={disabled} className={inputCls} data-testid="get-paid-bank-name" /></Field>
            <Field label="Account number" htmlFor="bank-number"><input id="bank-number" inputMode="numeric" value={form.bank_account_number} onChange={(e) => set("bank_account_number")(e.target.value)} disabled={disabled} className={cn(inputCls, "tabular-nums")} data-testid="get-paid-bank-number" /></Field>
            <Field label="IFSC" htmlFor="bank-ifsc"><input id="bank-ifsc" value={form.bank_ifsc} maxLength={11} onChange={(e) => set("bank_ifsc")(e.target.value.toUpperCase())} disabled={disabled} className={cn(inputCls, "tabular-nums")} placeholder="HDFC0001234" data-testid="get-paid-bank-ifsc" /></Field>
            <Field label="Bank (optional)" htmlFor="bank-bank"><input id="bank-bank" value={form.bank_name} onChange={(e) => set("bank_name")(e.target.value)} disabled={disabled} className={inputCls} placeholder="HDFC Bank" data-testid="get-paid-bank-bank" /></Field>
          </div>
        </div>
        <p className="flex gap-2 text-xs text-neutral-500"><Info className="mt-0.5 size-3.5 shrink-0" />UPI and bank payments go straight to you, with no fees from MAXIMUMOS. Customers tap "I've paid" and you confirm in Finance → Confirm payments, because only your bank can see the money arrive.</p>
        {settings.can_edit ? (
          <div><Button type="submit" disabled={save.isPending} className="bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="get-paid-save">{save.isPending ? "Saving…" : "Save payment details"}</Button></div>
        ) : <p className="text-xs text-neutral-500">Only owners and admins can change these.</p>}
      </form>
    </Panel>
  );
}

function OnlineSignup({ settings }: { settings: PaymentSettingsOut }) {
  const qc = useQueryClient();
  const scope = usePaymentsKey();
  const me = useMe().data;
  const org = me?.organization;
  const [form, setForm] = useState<OnlineSignupIn>({
    legal_business_name: org?.legal_name || org?.name || "", business_type: "proprietorship", pan: org?.pan ?? "", gstin: org?.gstin ?? null,
    contact_name: me?.user.name ?? "", email: me?.user.email ?? "", phone: "", street: org?.address ?? "", city: org?.city ?? "", state_code: org?.state_code ?? "",
    postal_code: "", account_number: settings.bank_account_number, ifsc: settings.bank_ifsc, beneficiary_name: settings.bank_account_name || org?.name || "", accept_terms: false,
  });
  const send = useMutation({
    mutationFn: (body: OnlineSignupIn) => apiPost<PaymentSettingsOut>("/payments/online", body),
    onSuccess: (data) => { qc.setQueryData([...scope, "settings"], data); toast.success("Online payments requested", { description: ONLINE_STATUS_LABEL[data.online.status] }); },
  });
  const set = (key: keyof OnlineSignupIn) => (value: string | boolean) => setForm((f) => ({ ...f, [key]: value }));
  const text = (key: keyof OnlineSignupIn, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label} htmlFor={`online-${key}`}>
      <input id={`online-${key}`} value={String(form[key] ?? "")} onChange={(e) => set(key)(e.target.value)} className={inputCls} data-testid={`online-${key}`} {...props} />
    </Field>
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); send.mutate({ ...form, gstin: form.gstin || null }); }} className="mt-4 flex flex-col gap-4" data-testid="online-signup-form" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        {text("legal_business_name", "Legal business name")}
        <Field label="Business type" htmlFor="online-business_type"><SimpleSelect id="online-business_type" value={form.business_type} onChange={(v) => set("business_type")(v)} options={BUSINESS_TYPES} testId="online-business_type" /></Field>
        {text("pan", "PAN (business or proprietor)", { maxLength: 10, className: cn(inputCls, "tabular-nums uppercase") })}
        {text("gstin", "GSTIN (optional)", { maxLength: 15, className: cn(inputCls, "tabular-nums uppercase") })}
        {text("contact_name", "Contact person")}
        {text("phone", "Mobile number", { inputMode: "tel" })}
        {text("email", "Email for Razorpay", { type: "email" })}
        {text("street", "Business address")}
        {text("city", "City")}
        <Field label="State" htmlFor="online-state_code"><SimpleSelect id="online-state_code" value={form.state_code} onChange={(v) => set("state_code")(v)} options={indianStates} placeholder="Choose a state" testId="online-state_code" /></Field>
        {text("postal_code", "PIN code", { inputMode: "numeric", maxLength: 6 })}
      </div>
      <div className="rounded-xl border border-neutral-200 p-3">
        <p className="mb-2 text-xs font-medium text-neutral-700">Where online payments are paid out</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {text("beneficiary_name", "Account holder name")}
          {text("account_number", "Account number", { inputMode: "numeric", className: cn(inputCls, "tabular-nums") })}
          {text("ifsc", "IFSC", { maxLength: 11, className: cn(inputCls, "tabular-nums uppercase") })}
        </div>
      </div>
      <label className="flex items-start gap-2.5 text-xs text-neutral-600">
        <Checkbox checked={form.accept_terms} onCheckedChange={(v) => set("accept_terms")(v === true)} className="mt-0.5" data-testid="online-accept" />
        I agree that MAXIMUMOS sets up a Razorpay account for this business, and that Razorpay verifies these details and deducts its fee (about 2% + GST) from each online payment.
      </label>
      {send.isError && <p className="text-xs text-red-700" data-testid="online-error">{errorMessage(send.error)}</p>}
      <div><Button type="submit" disabled={send.isPending || !form.accept_terms} className="gap-2 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="online-submit"><CreditCard className="size-4" />{send.isPending ? "Setting up…" : "Turn on online payments"}</Button></div>
    </form>
  );
}

function OnlinePayments({ settings }: { settings: PaymentSettingsOut }) {
  const online = settings.online;
  const [open, setOpen] = useState(false);
  return (
    <Panel testId="get-paid-online">
      <PanelTitle title="Online payments, recorded automatically" sub={`"Pay now" with UPI, cards or net banking. Each payment is marked against the invoice the moment it's made.`} />
      <ul className="mb-4 grid gap-2 text-sm text-neutral-600 sm:grid-cols-3">
        <li className="rounded-lg border border-neutral-200 p-3"><b className="block text-neutral-800">No Razorpay sign-up</b>You enter your details once, here.</li>
        <li className="rounded-lg border border-neutral-200 p-3"><b className="block text-neutral-800">Recorded for you</b>Payment, receipt email and the fee as an expense.</li>
        <li className="rounded-lg border border-neutral-200 p-3"><b className="block text-neutral-800">About 2% + GST</b>Razorpay's fee, deducted per payment. Money reaches your bank in about 2 working days.</li>
      </ul>
      {online.status === "activated" ? (
        <p className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.06] p-3 text-sm text-emerald-900" data-testid="online-active">
          <BadgeCheck className="size-4 shrink-0 text-emerald-700" /> Active{online.account_masked && ` · payouts to account ${online.account_masked}`}{online.activated_at && ` · since ${formatDate(online.activated_at)}`}. Customers now see “Pay now”.
          {online.mode === "simulated" && <span className="text-amber-800"> (local preview: simulated)</span>}
        </p>
      ) : online.status !== "not_started" && online.status !== "failed" ? (
        <p className="rounded-lg border border-brand-500/30 bg-brand-500/[0.06] p-3 text-sm text-brand-900" data-testid="online-pending">{ONLINE_STATUS_LABEL[online.status]}{online.requested_at && ` · requested ${formatDate(online.requested_at)}`}. UPI and bank transfer keep working meanwhile.</p>
      ) : !online.available ? (
        <p className="rounded-lg border border-neutral-200 p-3 text-sm text-neutral-600" data-testid="online-unavailable">Online payments are being switched on for MAXIMUMOS. Until then, customers pay by UPI or bank transfer and you confirm with one click.</p>
      ) : !online.entitled ? (
        <p className="rounded-lg border border-teal-500/30 bg-teal-500/[0.07] p-3 text-sm text-teal-900" data-testid="online-upgrade">Included in {online.required_plan} and higher plans. <Link to="/app/settings?tab=billing" className="font-medium underline-offset-2 hover:underline">See plans</Link></p>
      ) : !settings.can_manage_online ? (
        <p className="rounded-lg border border-neutral-200 p-3 text-sm text-neutral-600">Only the business owner can turn on online payments.</p>
      ) : (
        <>
          {online.status === "failed" && online.error && <p className="mb-3 text-xs text-red-700" data-testid="online-failed">Last attempt failed: {online.error}</p>}
          {open ? <OnlineSignup settings={settings} /> : <Button onClick={() => setOpen(true)} className="gap-2 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="online-start"><CreditCard className="size-4" /> Set up online payments</Button>}
        </>
      )}
    </Panel>
  );
}

export function GetPaidSettings() {
  const settings = usePaymentSettings();
  if (settings.isError) return <Panel testId="get-paid-error"><p className="text-sm text-neutral-600">{errorMessage(settings.error)}</p></Panel>;
  if (!settings.data) return <Panel testId="get-paid-loading"><p className="text-sm text-neutral-600">Loading…</p></Panel>;
  return (
    <div className="flex flex-col gap-4">
      <HowCustomersPay key={settings.data.upi_id + settings.data.bank_account_number} settings={settings.data} />
      <OnlinePayments settings={settings.data} />
    </div>
  );
}
