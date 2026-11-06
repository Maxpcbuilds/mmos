import { useState } from "react";
import type { FormEvent } from "react";
import { ShieldCheck, KeyRound, Laptop, Download, Trash2, Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader, Panel, PanelTitle, PhaseTag } from "@/components/common";
import { Field, SimpleSelect, businessTypes, indianStates, inputCls } from "@/components/fields";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { plans } from "@/lib/demo-data";
import { apiGet, apiPut } from "@/lib/api";
import { ME_KEY, errorMessage, useMe } from "@/lib/auth";
import type { AuditEvent, MeOut, OrgUpdate, Organization } from "@/lib/auth";
import { GSTIN_REGEX } from "@/lib/format";
import { cn } from "@/lib/utils";

const roleDesc: Record<string, string> = {
  Owner: "Everything, including billing and deleting the business",
  Admin: "Manage team, customers, finance and automations",
  Accountant: "Finance and reports only",
  Staff: "Customers and follow-ups; no finance totals",
};

function BusinessProfile() {
  const me = useMe();
  const org = me.data?.organization;
  return org ? <BusinessProfileForm key={org.id} org={org} /> : null;
}

function BusinessProfileForm({ org }: { org: Organization }) {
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
        <Field label="Display name" htmlFor="bp-name" error={errors.name}><input id="bp-name" value={f.name} onChange={(e) => set("name")(e.target.value)} aria-invalid={!!errors.name} className={inputCls} data-testid="settings-business-name-input" /></Field>
        <Field label="Legal name" htmlFor="bp-legal"><input id="bp-legal" value={f.legal} onChange={(e) => set("legal")(e.target.value)} className={inputCls} data-testid="settings-legal-name-input" /></Field>
        <Field label="GSTIN (optional)" htmlFor="bp-gstin" error={errors.gstin}><input id="bp-gstin" value={f.gstin} maxLength={15} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} aria-invalid={!!errors.gstin} className={cn(inputCls, "font-mono")} data-testid="settings-gstin-input" /></Field>
        <Field label="PAN (optional)" htmlFor="bp-pan" error={errors.pan}><input id="bp-pan" value={f.pan} maxLength={10} onChange={(e) => set("pan")(e.target.value.toUpperCase())} aria-invalid={!!errors.pan} className={cn(inputCls, "font-mono")} data-testid="settings-pan-input" /></Field>
        <Field label="State" htmlFor="bp-state"><SimpleSelect id="bp-state" value={f.state} onChange={set("state")} options={indianStates} placeholder="Choose state" testId="settings-state-select" /></Field>
        <Field label="Business type" htmlFor="bp-type"><SimpleSelect id="bp-type" value={f.type} onChange={set("type")} options={businessTypes} testId="settings-type-select" /></Field>
        <Field label="City" htmlFor="bp-city"><input id="bp-city" value={f.city} onChange={(e) => set("city")(e.target.value)} className={inputCls} data-testid="settings-city-input" /></Field>
        <Field label="Address" htmlFor="bp-address"><input id="bp-address" value={f.address} onChange={(e) => set("address")(e.target.value)} className={inputCls} data-testid="settings-address-input" /></Field>
        <div className="grid gap-4 rounded-xl border border-slate-800 p-4 md:col-span-2 md:grid-cols-3">
          <div><p className="text-[11px] text-slate-500">Financial year</p><p className="text-sm text-slate-100" data-testid="settings-fy">1 April – 31 March · {org.fy_label}</p></div>
          <div><p className="text-[11px] text-slate-500">Currency</p><p className="text-sm text-slate-100">INR (₹) · Indian grouping</p></div>
          <div><p className="text-[11px] text-slate-500">Invoice series</p><p className="flex items-center gap-2 text-sm text-slate-100">Set up with invoicing <PhaseTag phase={4} /></p></div>
        </div>
        {save.isError && <p role="alert" className="text-xs text-red-300 md:col-span-2" data-testid="settings-profile-error">{errorMessage(save.error)}</p>}
        <div className="md:col-span-2"><Button type="submit" disabled={save.isPending} className="bg-sky-500 text-[#0B0F19] hover:bg-sky-400" data-testid="settings-profile-save">{save.isPending ? "Saving…" : "Save profile"}</Button></div>
      </form>
    </Panel>
  );
}

const actionLabel: Record<string, string> = {
  "account.created": "Account created",
  "login.success": "Signed in",
  "login.failed": "Failed sign-in attempt",
  logout: "Signed out",
  "email.verified": "Email verified",
  "password.reset_requested": "Password reset requested",
  "password.reset": "Password changed",
  "organization.updated": "Business profile updated",
  "customer.created": "Customer added",
  "customer.updated": "Customer edited",
  "customer.deleted": "Customer deleted",
};

function ActivityLog() {
  const { data, isPending } = useQuery({ queryKey: ["auth", "activity"], queryFn: () => apiGet<AuditEvent[]>("/auth/activity") });
  return (
    <Panel testId="settings-activity-log" className="mt-4">
      <PanelTitle title="Recent activity" sub="Sign-ins and changes in your business account · last 25" />
      {isPending ? <p className="text-sm text-slate-500">Loading…</p> : (
        <div className="divide-y divide-slate-800/80">
          {(data ?? []).map((e) => (
            <div key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2.5" data-testid={`activity-${e.id}`}>
              <p className={cn("text-sm", e.action === "login.failed" ? "text-amber-300" : "text-slate-200")}>{actionLabel[e.action] ?? e.action}</p>
              {e.detail && <p className="truncate text-xs text-slate-500">{e.detail}</p>}
              <p className="ml-auto font-mono text-[11px] text-slate-500">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Kolkata" })}</p>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function TeamPanel() {
  const me = useMe().data;
  if (!me) return null;
  return (
    <Panel testId="settings-team">
      <PanelTitle title="Team & roles" sub="Only the owner can sign in for now" right={<PhaseTag phase={3} label="Invites in" />} />
      <div className="flex flex-wrap items-center gap-3 py-3" data-testid="team-member-owner">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-slate-100">{me.user.name}</p>
          <p className="text-xs text-slate-500">{me.user.email}</p>
        </div>
        <div className="text-right">
          <span className="rounded-full border border-slate-700 px-2.5 py-0.5 text-[11px] text-slate-200">Owner</span>
          <p className="mt-1 hidden text-[11px] text-slate-500 sm:block">{roleDesc.Owner}</p>
        </div>
      </div>
      <div className="mt-2 grid gap-2 rounded-xl border border-dashed border-slate-800 p-4 sm:grid-cols-3">
        {(["Admin", "Accountant", "Staff"] as const).map((r) => (
          <div key={r}><p className="text-xs font-medium text-slate-300">{r}</p><p className="text-[11px] text-slate-500">{roleDesc[r]}</p></div>
        ))}
      </div>
    </Panel>
  );
}

export default function SettingsPage() {
  const [notif, setNotif] = useState({ overdue: true, payments: true, leads: true, weekly: false });
  const flip = (k: keyof typeof notif) => (v: boolean) => {
    setNotif((s) => ({ ...s, [k]: v }));
    toast("Preference changed (demo)", { description: "Notification preferences are saved from Phase 8." });
  };

  return (
    <div>
      <PageHeader eyebrow="Settings" title="Settings" description="Business profile is saved to your account. Team, billing and notifications show planned features." />
      <Tabs defaultValue="profile">
        <div className="overflow-x-auto pb-1">
          <TabsList className="bg-[#111827]" data-testid="settings-tabs">
            <TabsTrigger value="profile" data-testid="settings-tab-profile">Business profile</TabsTrigger>
            <TabsTrigger value="team" data-testid="settings-tab-team">Team & roles</TabsTrigger>
            <TabsTrigger value="billing" data-testid="settings-tab-billing">Plan & billing</TabsTrigger>
            <TabsTrigger value="notifications" data-testid="settings-tab-notifications">Notifications</TabsTrigger>
            <TabsTrigger value="security" data-testid="settings-tab-security">Security</TabsTrigger>
            <TabsTrigger value="data" data-testid="settings-tab-data">Data & privacy</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="profile" className="mt-4"><BusinessProfile /></TabsContent>

        <TabsContent value="team" className="mt-4"><TeamPanel /></TabsContent>

        <TabsContent value="billing" className="mt-4">
          <Panel testId="settings-billing">
            <PanelTitle title="Plan & billing" sub="You're on the Free plan (sample)" right={<PhaseTag phase={7} label="Upgrades in" />} />
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {plans.map((p) => {
                const current = p.key === "free";
                return (
                  <div key={p.key} className={cn("rounded-xl border p-4", current ? "border-sky-500/40 bg-sky-500/[0.05]" : "border-slate-800")} data-testid={`billing-plan-${p.key}`}>
                    <div className="flex items-center justify-between"><p className="font-medium text-slate-100">{p.name}</p>{current && <span className="flex items-center gap-1 text-[11px] text-sky-300"><Check className="size-3" />Current</span>}</div>
                    <p className="mt-2 font-mono text-xl text-white">₹{p.price.toLocaleString("en-IN")}<span className="text-xs text-slate-500">/mo</span></p>
                    <Button size="sm" variant="outline" disabled={current} className="mt-4 w-full" data-testid={`billing-upgrade-${p.key}`} onClick={() => toast("Payments arrive in Phase 7", { description: "Razorpay checkout isn't connected in this preview." })}>
                      {current ? "Current plan" : `Upgrade to ${p.name}`}
                    </Button>
                  </div>
                );
              })}
            </div>
            <p className="mt-4 text-xs text-slate-500">Prices exclude 18% GST. Renewal dates, invoices and failed-payment retries will appear here once billing is live.</p>
          </Panel>
        </TabsContent>

        <TabsContent value="notifications" className="mt-4">
          <Panel testId="settings-notifications">
            <PanelTitle title="Notifications" sub="Email from noreply@maximumos.com (planned)" right={<PhaseTag phase={8} />} />
            {([
              ["overdue", "Invoice overdue alerts"],
              ["payments", "Payment received"],
              ["leads", "New lead added"],
              ["weekly", "Weekly business summary"],
            ] as const).map(([k, label]) => (
              <div key={k} className="flex items-center justify-between border-b border-slate-800/80 py-3 last:border-0">
                <p className="text-sm text-slate-200">{label}</p>
                <Switch checked={notif[k]} onCheckedChange={flip(k)} data-testid={`notif-toggle-${k}`} aria-label={label} />
              </div>
            ))}
          </Panel>
        </TabsContent>

        <TabsContent value="security" className="mt-4">
          <div className="grid gap-4 md:grid-cols-3">
            {[
              { icon: KeyRound, live: true, title: "Password", text: "Hashed with bcrypt on the server. Forgot it? Use “Forgot password” on the login page to get a one-time reset link." },
              { icon: ShieldCheck, live: false, title: "Two-factor authentication", text: "Authenticator-app codes for owners and admins." },
              { icon: Laptop, live: true, title: "Sessions", text: "You stay signed in for 7 days via a secure httpOnly cookie. Resetting your password signs out every device." },
            ].map((x) => (
              <Panel key={x.title} testId={`security-${x.title.toLowerCase().replace(/\W+/g, "-")}`}>
                <x.icon className="size-5 text-sky-300" />
                <h3 className="mt-3 text-base font-semibold text-slate-100">{x.title}</h3>
                <p className="mt-1 text-sm text-slate-400">{x.text}</p>
                <div className="mt-4">{x.live ? <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10.5px] text-emerald-300" data-testid="security-live-tag"><Check className="size-3" /> Live</span> : <PhaseTag phase={9} />}</div>
              </Panel>
            ))}
          </div>
          <ActivityLog />
        </TabsContent>

        <TabsContent value="data" className="mt-4">
          <Panel testId="settings-data-privacy">
            <PanelTitle title="Data & privacy" sub="Aligned with India's Digital Personal Data Protection Act, 2023 and DPDP Rules, 2025" />
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-slate-800 p-4">
                <Download className="size-5 text-sky-300" />
                <p className="mt-3 text-sm font-medium text-slate-100">Export all business data</p>
                <p className="mt-1 text-xs text-slate-400">Download customers, invoices and expenses as CSV/Excel.</p>
                <div className="mt-3 flex items-center gap-2"><Button size="sm" variant="outline" disabled data-testid="data-export-btn">Request export</Button><PhaseTag phase={4} /></div>
              </div>
              <div className="rounded-xl border border-red-500/20 p-4">
                <Trash2 className="size-5 text-red-300" />
                <p className="mt-3 text-sm font-medium text-slate-100">Delete business account</p>
                <p className="mt-1 text-xs text-slate-400">Personal data is erased on request; financial records follow the retention policy described in the blueprint.</p>
                <div className="mt-3 flex items-center gap-2"><Button size="sm" variant="outline" disabled data-testid="data-delete-btn">Delete account</Button><PhaseTag phase={9} /></div>
              </div>
            </div>
          </Panel>
        </TabsContent>
      </Tabs>
    </div>
  );
}
