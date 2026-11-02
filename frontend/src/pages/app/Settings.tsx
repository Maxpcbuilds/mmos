import { useState } from "react";
import type { FormEvent } from "react";
import { ShieldCheck, KeyRound, Laptop, Download, Trash2, Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader, Panel, PanelTitle, PhaseTag } from "@/components/common";
import { Field, SimpleSelect, businessTypes, indianStates, inputCls } from "@/components/fields";
import { demoApi, plans, useDemo } from "@/lib/demo-data";
import { GSTIN_REGEX, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const roleDesc: Record<string, string> = {
  Owner: "Everything, including billing and deleting the business",
  Admin: "Manage team, customers, finance and automations",
  Accountant: "Finance and reports only",
  Staff: "Customers and follow-ups; no finance totals",
};

function BusinessProfile() {
  const org = useDemo("organization", demoApi.organization);
  const [f, setF] = useState({ name: org.name, legal: org.legal_name, gstin: org.gstin, pan: org.pan, state: org.state_code, type: "digital-agency", address: org.address });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.name.trim().length < 2) er.name = "Business name is required";
    if (!GSTIN_REGEX.test(f.gstin)) er.gstin = "GSTIN format looks wrong";
    else if (f.gstin.slice(0, 2) !== f.state) er.gstin = "GSTIN state code doesn't match the state";
    else if (f.gstin.slice(2, 12) !== f.pan) er.pan = "PAN should match characters 3–12 of the GSTIN";
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(f.pan)) er.pan = "PAN format looks wrong";
    setErrors(er);
    if (Object.keys(er).length) return;
    toast.success("Profile looks valid", { description: "Demo only — saving arrives in Phase 2." });
  };
  return (
    <Panel testId="settings-business-profile">
      <PanelTitle title="Business profile" sub="Used on invoices and reports" right={<PhaseTag phase={2} label="Saving in" />} />
      <form onSubmit={submit} noValidate className="grid gap-4 md:grid-cols-2" data-testid="business-profile-form">
        <Field label="Display name" htmlFor="bp-name" error={errors.name}><input id="bp-name" value={f.name} onChange={(e) => set("name")(e.target.value)} className={inputCls} data-testid="settings-business-name-input" /></Field>
        <Field label="Legal name" htmlFor="bp-legal"><input id="bp-legal" value={f.legal} onChange={(e) => set("legal")(e.target.value)} className={inputCls} data-testid="settings-legal-name-input" /></Field>
        <Field label="GSTIN" htmlFor="bp-gstin" error={errors.gstin}><input id="bp-gstin" value={f.gstin} maxLength={15} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} aria-invalid={!!errors.gstin} className={cn(inputCls, "font-mono")} data-testid="settings-gstin-input" /></Field>
        <Field label="PAN" htmlFor="bp-pan" error={errors.pan}><input id="bp-pan" value={f.pan} maxLength={10} onChange={(e) => set("pan")(e.target.value.toUpperCase())} aria-invalid={!!errors.pan} className={cn(inputCls, "font-mono")} data-testid="settings-pan-input" /></Field>
        <Field label="State" htmlFor="bp-state"><SimpleSelect id="bp-state" value={f.state} onChange={set("state")} options={indianStates} testId="settings-state-select" /></Field>
        <Field label="Business type" htmlFor="bp-type"><SimpleSelect id="bp-type" value={f.type} onChange={set("type")} options={businessTypes} testId="settings-type-select" /></Field>
        <Field label="Address" htmlFor="bp-address" className="md:col-span-2"><input id="bp-address" value={f.address} onChange={(e) => set("address")(e.target.value)} className={inputCls} data-testid="settings-address-input" /></Field>
        <div className="grid gap-4 rounded-xl border border-slate-800 p-4 md:col-span-2 md:grid-cols-3">
          <div><p className="text-[11px] text-slate-500">Financial year</p><p className="text-sm text-slate-100" data-testid="settings-fy">1 April – 31 March · {org.fy_label}</p></div>
          <div><p className="text-[11px] text-slate-500">Currency</p><p className="text-sm text-slate-100">INR (₹) · Indian grouping</p></div>
          <div><p className="text-[11px] text-slate-500">Invoice series</p><p className="font-mono text-sm text-slate-100">NPS/2025-26/####</p></div>
        </div>
        <div className="md:col-span-2"><Button type="submit" className="bg-sky-500 text-[#0B0F19] hover:bg-sky-400" data-testid="settings-profile-save">Validate (demo)</Button></div>
      </form>
    </Panel>
  );
}

export default function SettingsPage() {
  const team = useDemo("team", demoApi.team);
  const [notif, setNotif] = useState({ overdue: true, payments: true, leads: true, weekly: false });
  const flip = (k: keyof typeof notif) => (v: boolean) => {
    setNotif((s) => ({ ...s, [k]: v }));
    toast("Preference changed (demo)", { description: "Notification preferences are saved from Phase 8." });
  };

  return (
    <div>
      <PageHeader eyebrow="Settings" title="Settings" description="Business profile, team, plan and security for Nimbus Pixel Studio (sample)." />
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

        <TabsContent value="team" className="mt-4">
          <Panel testId="settings-team">
            <PanelTitle title="Team & roles" sub="Role-based access is enforced on the server from Phase 2" right={<Button size="sm" variant="outline" data-testid="invite-member-btn" onClick={() => toast("Invites arrive in Phase 2", { description: "Demo only." })}>Invite member</Button>} />
            <div className="divide-y divide-slate-800/80">
              {team.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center gap-3 py-3" data-testid={`team-member-${m.id}`}>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-100">{m.name}</p>
                    <p className="text-xs text-slate-500">{m.email} · active {formatDate(m.last_active)}</p>
                  </div>
                  <div className="text-right">
                    <span className="rounded-full border border-slate-700 px-2.5 py-0.5 text-[11px] text-slate-200">{m.role}</span>
                    <p className="mt-1 hidden text-[11px] text-slate-500 sm:block">{roleDesc[m.role]}</p>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        </TabsContent>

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
              { icon: KeyRound, title: "Password", text: "Hashed with a modern algorithm on the server. Change password arrives with real accounts." },
              { icon: ShieldCheck, title: "Two-factor authentication", text: "Authenticator-app codes for owners and admins." },
              { icon: Laptop, title: "Active sessions", text: "See and sign out devices; sessions use secure httpOnly cookies." },
            ].map((x) => (
              <Panel key={x.title} testId={`security-${x.title.toLowerCase().replace(/\W+/g, "-")}`}>
                <x.icon className="size-5 text-sky-300" />
                <h3 className="mt-3 text-base font-semibold text-slate-100">{x.title}</h3>
                <p className="mt-1 text-sm text-slate-400">{x.text}</p>
                <div className="mt-4"><PhaseTag phase={2} /></div>
              </Panel>
            ))}
          </div>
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
                <div className="mt-3 flex items-center gap-2"><Button size="sm" variant="outline" disabled data-testid="data-delete-btn">Delete account</Button><PhaseTag phase={2} /></div>
              </div>
            </div>
          </Panel>
        </TabsContent>
      </Tabs>
    </div>
  );
}
