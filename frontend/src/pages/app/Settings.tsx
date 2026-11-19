import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { FormEvent } from "react";
import { KeyRound, BellRing, Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader, Panel, PanelTitle } from "@/components/common";
import { Field, SimpleSelect, businessTypes, indianStates, inputCls } from "@/components/fields";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BillingPanel } from "@/components/billing/BillingPanel";
import { apiGet, apiPut } from "@/lib/api";
import { ME_KEY, errorMessage, useMe } from "@/lib/auth";
import type { AuditEvent, MeOut, OrgUpdate, Organization } from "@/lib/auth";
import { GSTIN_REGEX } from "@/lib/format";
import { cn } from "@/lib/utils";
import TeamPanel from '@/components/TeamPanel';
import { NotificationPreferences } from '@/components/NotificationPreferences';
import { GetPaidSettings } from '@/components/payments/GetPaidSettings';
import { OrganizationPanel } from '@/components/OrganizationControls';
import { PrivacyPanel } from '@/components/PrivacyPanel';
import { TwoStepSignIn } from '@/components/TwoStepSignIn';
import { SignedInDevices } from '@/components/SignedInDevices';
import { Passkeys } from '@/components/Passkeys';

function BusinessProfile() {
  const me = useMe();
  const org = me.data?.organization;
  return org ? <BusinessProfileForm key={org.id} org={org} /> : null;
}

function BusinessProfileForm({ org }: { org: Organization }) {
  const role = useMe().data?.user.role;
  const canEdit = role === 'owner' || role === 'admin';
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: org.name, legal: org.legal_name, gstin: org.gstin ?? "", pan: org.pan, state: org.state_code,
    type: org.business_type, city: org.city, address: org.address,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const save = useMutation({
    mutationFn: (body: OrgUpdate) => apiPut<Organization>("/organization", body),
    onSuccess: (o) => {
      qc.setQueryData<MeOut | null>(ME_KEY, (prev) => (prev ? { ...prev, organization: o } : prev));
      toast.success("Business profile saved");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.name.trim().length < 2) er.name = "Business name is required";
    if (f.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(f.pan)) er.pan = "PAN format looks wrong";
    if (f.gstin) {
      if (!GSTIN_REGEX.test(f.gstin)) er.gstin = "GSTIN format looks wrong";
      else if (f.state && f.gstin.slice(0, 2) !== f.state) er.gstin = "GSTIN state code doesn't match the state";
      else if (f.pan && f.gstin.slice(2, 12) !== f.pan) er.pan = "PAN should match characters 3–12 of the GSTIN";
    }
    setErrors(er);
    if (Object.keys(er).length) return;
    save.mutate({
      name: f.name.trim(), legal_name: f.legal.trim(), gstin: f.gstin.trim() || null, pan: f.pan.trim(),
      state_code: f.state, city: f.city.trim(), address: f.address.trim(), business_type: f.type,
    });
  };
  return (
    <Panel testId="settings-business-profile">
      <PanelTitle title="Business profile" sub="Used on invoices and reports · saved to your account" />
      <form onSubmit={submit} noValidate className="grid gap-4 md:grid-cols-2" data-testid="business-profile-form">
        {!canEdit && <p className="text-sm text-amber-300 md:col-span-2" data-testid="profile-readonly-notice">Your profile is read-only. An Owner or Admin can make changes.</p>}
        <fieldset disabled={!canEdit} className="contents" data-testid="business-profile-fields">
        <Field label="Display name" htmlFor="bp-name" error={errors.name}><input id="bp-name" value={f.name} onChange={(e) => set("name")(e.target.value)} aria-invalid={!!errors.name} className={inputCls} data-testid="settings-business-name-input" /></Field>
        <Field label="Legal name" htmlFor="bp-legal"><input id="bp-legal" value={f.legal} onChange={(e) => set("legal")(e.target.value)} className={inputCls} data-testid="settings-legal-name-input" /></Field>
        <Field label="GSTIN (optional)" htmlFor="bp-gstin" error={errors.gstin}><input id="bp-gstin" value={f.gstin} maxLength={15} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} aria-invalid={!!errors.gstin} className={cn(inputCls, "font-mono")} data-testid="settings-gstin-input" /></Field>
        <Field label="PAN (optional)" htmlFor="bp-pan" error={errors.pan}><input id="bp-pan" value={f.pan} maxLength={10} onChange={(e) => set("pan")(e.target.value.toUpperCase())} aria-invalid={!!errors.pan} className={cn(inputCls, "font-mono")} data-testid="settings-pan-input" /></Field>
        <Field label="State" htmlFor="bp-state"><SimpleSelect id="bp-state" value={f.state} onChange={set("state")} options={indianStates} placeholder="Choose state" testId="settings-state-select" /></Field>
        <Field label="Business type" htmlFor="bp-type"><SimpleSelect id="bp-type" value={f.type} onChange={set("type")} options={businessTypes} testId="settings-type-select" /></Field>
        <Field label="City" htmlFor="bp-city"><input id="bp-city" value={f.city} onChange={(e) => set("city")(e.target.value)} className={inputCls} data-testid="settings-city-input" /></Field>
        <Field label="Address" htmlFor="bp-address"><input id="bp-address" value={f.address} onChange={(e) => set("address")(e.target.value)} className={inputCls} data-testid="settings-address-input" /></Field>
        <div className="grid gap-4 rounded-xl border border-neutral-800 p-4 md:col-span-2 md:grid-cols-3">
          <div><p className="text-[11px] text-neutral-500">Financial year</p><p className="text-sm text-neutral-100" data-testid="settings-fy">1 April – 31 March · {org.fy_label}</p></div>
          <div><p className="text-[11px] text-neutral-500">Currency</p><p className="text-sm text-neutral-100">INR (₹) · Indian grouping</p></div>
          {/* Same format the server gives each new invoice: INV/<financial year>/<4-digit number>, restarting every 1 April. */}
          <div><p className="text-[11px] text-neutral-500">Invoice series</p><p className="text-sm text-neutral-100" data-testid="settings-invoice-series"><span className="font-mono">INV/{org.fy_label.replace(/^FY\s*/, "")}/0001</span> onwards · automatic</p></div>
        </div>
        {save.isError && <p role="alert" className="text-xs text-red-300 md:col-span-2" data-testid="settings-profile-error">{errorMessage(save.error)}</p>}
        <div className="md:col-span-2"><Button type="submit" disabled={save.isPending || !canEdit} className="bg-mint-400 text-canvas hover:bg-mint-300" data-testid="settings-profile-save">{save.isPending ? "Saving…" : "Save profile"}</Button></div>
        </fieldset>
      </form>
    </Panel>
  );
}

const actionLabel: Record<string, string> = {
  "account.created": "Account created",
  "login.success": "Signed in",
  "login.failed": "Failed sign-in attempt",
  "login.locked": "Sign-in paused after many wrong passwords",
  "login.new_device": "Signed in from a new device",
  "sessions.signed_out": "Signed out other devices",
  "mfa.enabled": "Two-step sign-in turned on",
  "mfa.disabled": "Two-step sign-in turned off",
  "mfa.recovery_codes": "New recovery codes made",
  "mfa.reset_by_support": "Two-step sign-in reset by MAXIMUMOS support",
  "passkey.added": "Passkey added",
  "passkey.removed": "Passkey removed",
  logout: "Signed out",
  "email.verified": "Email verified",
  "password.reset_requested": "Password reset requested",
  "password.reset": "Password changed",
  "organization.updated": "Business profile updated",
  "customer.created": "Customer added",
  "customer.updated": "Customer edited",
  "customer.deleted": "Customer deleted",
  "customer.whatsapp_agreed": "Customer agreed to WhatsApp messages",
  "customer.whatsapp_off": "WhatsApp messages turned off for a customer",
  "customer.whatsapp_opt_out": "Customer replied STOP on WhatsApp",
  "whatsapp.connected": "WhatsApp number connected",
  "whatsapp.disconnected": "WhatsApp number disconnected",
  "whatsapp.connect_failed": "WhatsApp connection didn't finish",
};

function ActivityLog() {
  const me = useMe().data;
  const { data, isPending, error } = useQuery({ queryKey: ["auth", "activity", me?.organization.id], queryFn: () => apiGet<AuditEvent[]>("/auth/activity") });
  return (
    <Panel testId="settings-activity-log" className="mt-4">
      <PanelTitle title="Recent activity" sub="Sign-ins and changes in your business account · last 25" />
      {error && <p role="alert" className="text-sm text-red-300" data-testid="activity-load-error">{errorMessage(error)}</p>}
      {isPending ? <p className="text-sm text-neutral-500">Loading…</p> : (
        <div className="divide-y divide-neutral-800/80">
          {(data ?? []).map((e) => (
            <div key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2.5" data-testid={`activity-${e.id}`}>
              <p className={cn("text-sm", ["login.failed", "login.locked", "login.new_device", "mfa.disabled", "mfa.reset_by_support", "passkey.added"].includes(e.action) ? "text-amber-300" : "text-neutral-200")}>{actionLabel[e.action] ?? e.action}</p>
              {e.detail && <p className="truncate text-xs text-neutral-500">{e.detail}</p>}
              <p className="ml-auto font-mono text-[11px] text-neutral-500">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Kolkata" })}</p>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

const SETTINGS_TABS = ["profile", "team", "payments", "billing", "notifications", "security", "data"] as const;

export default function SettingsPage() {
  const me = useMe().data;
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = SETTINGS_TABS.find((t) => t === searchParams.get("tab")) ?? "profile";

  return (
    <div>
      <PageHeader eyebrow="Settings" title="Settings" description="Manage your businesses, team access, how customers pay you, plan & billing, notifications and security." />
      <Tabs value={tab} onValueChange={(value) => setSearchParams(value === "profile" ? {} : { tab: String(value) }, { replace: true })}>
        <div className="overflow-x-auto pb-1">
          <TabsList className="bg-surface" data-testid="settings-tabs">
            <TabsTrigger value="profile" data-testid="settings-tab-profile">Business profile</TabsTrigger>
            <TabsTrigger value="team" data-testid="settings-tab-team">Team & roles</TabsTrigger>
            {me?.user.role !== "staff" && <TabsTrigger value="payments" data-testid="settings-tab-payments">Get paid</TabsTrigger>}
            <TabsTrigger value="billing" data-testid="settings-tab-billing">Plan & billing</TabsTrigger>
            <TabsTrigger value="notifications" data-testid="settings-tab-notifications">Notifications</TabsTrigger>
            <TabsTrigger value="security" data-testid="settings-tab-security">Security</TabsTrigger>
            <TabsTrigger value="data" data-testid="settings-tab-data">Data & privacy</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="profile" className="mt-4"><OrganizationPanel /><BusinessProfile /></TabsContent>

        <TabsContent value="team" className="mt-4"><TeamPanel /></TabsContent>

        <TabsContent value="payments" className="mt-4">{me?.user.role === "staff" ? <Panel testId="get-paid-restricted"><p className="text-sm text-neutral-400">Payment details are managed by owners, admins and accountants.</p></Panel> : <GetPaidSettings />}</TabsContent>

        <TabsContent value="billing" className="mt-4"><BillingPanel /></TabsContent>

        <TabsContent value="notifications" className="mt-4"><NotificationPreferences /></TabsContent>

        <TabsContent value="security" className="mt-4">
          <TwoStepSignIn />
          <Passkeys />
          <SignedInDevices />
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {[
              { icon: KeyRound, live: true, title: "Password", text: "Stored scrambled (bcrypt), so nobody can read it, not even MAXIMUMOS. Common passwords and passwords leaked from other websites are refused. Forgot it? Use “Forgot password” on the login page." },
              { icon: BellRing, live: true, title: "Sign-in alerts", text: "A sign-in from a device we haven't seen before, or a new passkey on your account, sends you an email at once, with a button to lock everyone else out. You stay signed in for 7 days; a new password signs out every device." },
            ].map((x) => (
              <Panel key={x.title} testId={`security-${x.title.toLowerCase().replace(/\W+/g, "-")}`}>
                <x.icon className="size-5 text-mint-300" />
                <h3 className="mt-3 text-base font-semibold text-neutral-100">{x.title}</h3>
                <p className="mt-1 text-sm text-neutral-400">{x.text}</p>
                <div className="mt-4">{x.live ? <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10.5px] text-emerald-300" data-testid={`security-live-${x.title.toLowerCase().replace(/\W+/g, "-")}`}><Check className="size-3" /> Live</span> : <span className="rounded-full border border-neutral-700 px-2 py-0.5 font-mono text-[10.5px] text-neutral-400">Planned</span>}</div>
              </Panel>
            ))}
          </div>
          {(me?.user.role === 'owner' || me?.user.role === 'admin') ? <ActivityLog /> : <p className="mt-4 text-sm text-neutral-400" data-testid="security-activity-restricted">Organization security activity is visible to Owners and Admins only.</p>}
        </TabsContent>

        <TabsContent value="data" className="mt-4"><PrivacyPanel /></TabsContent>
      </Tabs>
    </div>
  );
}
