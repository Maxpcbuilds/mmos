import { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BellRing, CalendarClock, HeartHandshake, CheckCircle2, MinusCircle, XCircle, Clock, Eye, Lock, Mail, Loader2, PauseCircle, RotateCw, ShieldCheck,
  MessageCircle, CheckCheck,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader, Panel, PanelTitle, fadeUp, stagger } from "@/components/common";
import { WhatsAppPanel } from "@/components/WhatsAppPanel";
import { inputCls } from "@/components/fields";
import { apiPut } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { EMAIL_REGEX, formatDateTimeIST, formatINR } from "@/lib/format";
import {
  useAutomationActivity, useAutomations, useAutomationsKey, useEmailPreview, useUpcomingReminders,
} from "@/lib/automations";
import type { AutomationKey, AutomationOut, AutomationUpdate, DeliveryOut, DeliveryStatus, UpcomingReminder } from "@/lib/automations";
import { useWhatsApp } from "@/lib/whatsapp";
import { cn } from "@/lib/utils";
import { trialPlansOf, usePlans } from "@/lib/billing";

const icons: Record<string, LucideIcon> = { payment_reminders: BellRing, payment_receipts: HeartHandshake, weekly_summary: CalendarClock };
const deliveryStyle: Record<DeliveryStatus, { icon: LucideIcon; tone: string; label: string }> = {
  sent: { icon: CheckCircle2, tone: "text-emerald-300", label: "Sent" },
  queued: { icon: Clock, tone: "text-mint-300", label: "Queued" },
  sending: { icon: Loader2, tone: "text-mint-300", label: "Sending" },
  failed: { icon: XCircle, tone: "text-red-300", label: "Failed" },
  skipped: { icon: MinusCircle, tone: "text-neutral-400", label: "Not sent" },
};

function nextRunText(item: AutomationOut): string {
  if (item.state === "paused") return `Paused — needs the ${item.required_plan} plan`;
  if (item.state !== "on") return "Off";
  if (!item.next_run_at) return "On · sends when a payment is recorded";
  return new Date(item.next_run_at).getTime() <= Date.now() + 60_000 ? "On · running in the next minute" : `On · next run ${formatDateTimeIST(item.next_run_at)}`;
}

function useUpdateAutomation() {
  const qc = useQueryClient();
  const scope = useAutomationsKey();
  return useMutation({
    mutationFn: ({ key, body }: { key: AutomationKey; body: AutomationUpdate; message?: string }) => apiPut<AutomationOut>(`/automations/${key}`, body),
    onSuccess: (item, vars) => {
      qc.invalidateQueries({ queryKey: scope });
      toast.success(vars.message ?? `${item.name} ${item.enabled ? "switched on" : "switched off"}`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}

function EmailPreviewDialog({ automation, onClose }: { automation: AutomationKey | null; onClose: () => void }) {
  const preview = useEmailPreview(automation);
  return (
    <Dialog open={!!automation} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-neutral-800 bg-sunken sm:max-w-2xl" data-testid="email-preview-dialog">
        <DialogHeader>
          <DialogTitle className="text-neutral-50">Email preview</DialogTitle>
          <DialogDescription>
            {preview.data ? <>To {preview.data.to_label}{preview.data.sample && " · sample invoice (no reminder is due right now)"}</> : "Loading…"}
          </DialogDescription>
        </DialogHeader>
        {preview.isError && <p className="text-sm text-red-300">{errorMessage(preview.error)}</p>}
        {preview.data && (
          <div className="min-w-0">
            <p className="mb-2 break-words rounded-lg border border-neutral-800 bg-surface px-3 py-2 text-sm text-neutral-200" data-testid="email-preview-subject"><span className="text-neutral-500">Subject: </span>{preview.data.subject}</p>
            {/* sandbox="" : no scripts, no navigation, no forms — the email is shown, never executed. */}
            <iframe title="Email preview" sandbox="" srcDoc={preview.data.html} className="h-[55vh] w-full rounded-lg border border-neutral-800 bg-white" data-testid="email-preview-frame" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EnableRemindersDialog({ item, open, onClose }: { item: AutomationOut; open: boolean; onClose: () => void }) {
  const [email, setEmail] = useState(item.contact_email ?? "");
  const upcoming = useUpcomingReminders(open);
  const update = useUpdateAutomation();
  const valid = EMAIL_REGEX.test(email.trim());
  const sending = upcoming.data?.items.filter((r) => r.will_send) ?? [];
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="border-neutral-800 bg-sunken sm:max-w-lg" data-testid="enable-reminders-dialog">
        <DialogHeader>
          <DialogTitle className="text-neutral-50">Switch on payment reminder emails?</DialogTitle>
          <DialogDescription>Emails go to your customers from “your business name via MAXIMUMOS”, at 9:00 AM IST. Each invoice gets at most one email per stage, and none once it's paid.</DialogDescription>
        </DialogHeader>
        <label className="flex flex-col gap-1.5 text-sm text-neutral-300" htmlFor="contact-email">
          Where should customers reply?
          <input id="contact-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} placeholder="accounts@yourbusiness.in" data-testid="reminders-contact-email" />
          <span className="text-xs text-neutral-500">Shown in every reminder: “Questions about this invoice? Write to … at {email || "this address"}.”</span>
        </label>
        <div className="rounded-xl border border-neutral-800 p-3 text-sm" data-testid="enable-reminders-upcoming">
          {upcoming.isLoading ? <p className="text-neutral-400">Checking which invoices are due…</p> : upcoming.data && (
            <>
              <p className="text-neutral-200">
                {sending.length === 0 ? "No reminders are due at the next run." : `${sending.length} customer${sending.length === 1 ? "" : "s"} will get a reminder on ${formatDateTimeIST(upcoming.data.run_at).split(",")[0]} at 9:00 AM IST.`}
                {upcoming.data.held > 0 && <span className="text-neutral-400"> {upcoming.data.held} held back (see reasons after switching on).</span>}
              </p>
              {sending.length > 0 && (
                <ul className="mt-2 flex max-h-40 flex-col gap-1 overflow-y-auto text-xs text-neutral-400">
                  {sending.map((r) => <li key={r.invoice_id} className="flex min-w-0 justify-between gap-3"><span className="truncate">{r.customer_name} · {r.number}</span><span className="shrink-0 font-mono text-neutral-300">{formatINR(r.balance_paise)}</span></li>)}
                </ul>
              )}
            </>
          )}
        </div>
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            disabled={!valid || update.isPending}
            className="bg-mint-400 text-canvas hover:bg-mint-300"
            data-testid="enable-reminders-confirm"
            onClick={() => update.mutate({ key: "payment_reminders", body: { enabled: true, contact_email: email.trim() } }, { onSuccess: onClose })}
          >
            {update.isPending ? "Switching on…" : "Switch on"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ContactEmail({ item, canManage }: { item: AutomationOut; canManage: boolean }) {
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState(item.contact_email ?? "");
  const update = useUpdateAutomation();
  if (!item.contact_email) return null;
  if (!editing) {
    return (
      <p className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-neutral-400" data-testid="reminders-contact-line">
        <Mail className="size-3.5 shrink-0" /> Customers reply to <span className="min-w-0 break-all text-neutral-200">{item.contact_email}</span>
        {canManage && <button type="button" className="text-mint-300 hover:text-mint-200" onClick={() => setEditing(true)} data-testid="reminders-contact-edit">Change</button>}
      </p>
    );
  }
  return (
    <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); update.mutate({ key: "payment_reminders", body: { enabled: item.enabled, contact_email: email.trim() } }, { onSuccess: () => setEditing(false) }); }}>
      <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={cn(inputCls, "h-9 min-w-0 flex-1 basis-48")} aria-label="Reply-to email" data-testid="reminders-contact-input" />
      <Button size="sm" type="submit" disabled={!EMAIL_REGEX.test(email.trim()) || update.isPending}>Save</Button>
      <Button size="sm" type="button" variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
    </form>
  );
}

function ChannelRow({ icon: Icon, label, note, checked, disabled, onChange, testId }: {
  icon: LucideIcon; label: string; note?: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void; testId: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm text-neutral-200"><Icon className="size-3.5 text-neutral-400" />{label}</p>
        {note && <p className="text-[11px] text-neutral-500">{note}</p>}
      </div>
      <Switch checked={checked} disabled={disabled} onCheckedChange={(v: boolean) => onChange(v)} data-testid={testId} aria-label={`Send reminders by ${label}`} />
    </div>
  );
}

function ReminderChannels({ item, canManage }: { item: AutomationOut; canManage: boolean }) {
  const wa = useWhatsApp();
  const update = useUpdateAutomation();
  const data = wa.data;
  if (!data?.available) return null;
  const set = (channel: "email" | "whatsapp", value: boolean) => update.mutate({
    key: "payment_reminders", body: { enabled: item.enabled, [channel]: value },
    message: `${channel === "email" ? "Email" : "WhatsApp"} reminders ${value ? "switched on" : "switched off"}`,
  });
  const whatsappNote = !data.entitled ? `Needs the ${data.required_plan} plan`
    : !data.connected ? "Connect your number below first"
    : data.status === "needs_reconnect" ? "Connect WhatsApp again below"
    : data.template_status === "pending" ? "Starts once Meta approves your message"
    : data.template_status !== "approved" ? "Waiting on Meta's approval" : data.connected ? `From ${data.display_phone}` : undefined;
  return (
    <div className="mt-3 flex flex-col gap-2.5 rounded-lg border border-neutral-800 bg-sunken/60 p-3" data-testid="reminder-channels">
      <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Send by</p>
      <ChannelRow icon={Mail} label="Email" checked={item.email_on} testId="reminder-channel-email"
        disabled={!canManage || update.isPending || (item.email_on && !item.whatsapp_on)} onChange={(v) => set("email", v)} />
      <ChannelRow icon={MessageCircle} label="WhatsApp" note={whatsappNote} checked={item.whatsapp_on} testId="reminder-channel-whatsapp"
        disabled={!canManage || update.isPending || !data.connected || !data.entitled || (item.whatsapp_on && !item.email_on)} onChange={(v) => set("whatsapp", v)} />
    </div>
  );
}

function AutomationCard({ item, canManage, canStartTrial, onPreview }: { item: AutomationOut; canManage: boolean; canStartTrial: boolean; onPreview: (k: AutomationKey) => void }) {
  const Icon = icons[item.key] ?? BellRing;
  const update = useUpdateAutomation();
  const catalog = usePlans().data;
  // The plan this automation needs, when it has a free trial the owner can still start (Starter, or Professional during the launch offer).
  const trial = canStartTrial ? trialPlansOf(catalog).find((p) => p.name === item.required_plan) : undefined;
  const [confirming, setConfirming] = useState(false);
  const on = item.state === "on";
  const toggle = (value: boolean) => {
    if (value && item.key === "payment_reminders") return setConfirming(true);
    update.mutate({ key: item.key as AutomationKey, body: { enabled: value } });
  };
  return (
    <motion.div variants={fadeUp} className={cn("panel flex min-w-0 flex-col p-5", on && "border-mint-500/30", item.state === "paused" && "border-amber-500/30")} data-testid={`automation-card-${item.key}`}>
      <div className="flex items-start justify-between gap-3">
        <span className={cn("grid size-10 place-items-center rounded-xl border", on ? "border-mint-500/30 bg-mint-500/10" : "border-neutral-800 bg-neutral-800/40")}>
          <Icon className={cn("size-5", on ? "text-mint-300" : "text-neutral-500")} />
        </span>
        {item.available && canManage && (
          <Switch checked={item.enabled} disabled={update.isPending || (!item.entitled && !item.enabled)} onCheckedChange={(v: boolean) => toggle(v)}
            data-testid={`automation-toggle-${item.key}`} aria-label={`Switch ${item.name} ${item.enabled ? "off" : "on"}`} />
        )}
      </div>
      <h3 className="mt-4 text-base font-semibold text-neutral-100">{item.name}</h3>
      <p className="mt-1 text-sm leading-relaxed text-neutral-400">{item.description}</p>
      <div className="mt-4 flex flex-wrap gap-2 text-[11px]">
        <span className="rounded-md border border-neutral-800 bg-sunken px-2 py-1 text-neutral-300">{item.schedule}</span>
        <span className="rounded-md border border-neutral-800 bg-sunken px-2 py-1 text-neutral-300">{item.channel}</span>
        {item.available && <span className="rounded-md border border-neutral-800 bg-sunken px-2 py-1 text-neutral-400">{item.required_plan} plan +</span>}
      </div>

      {!item.available ? (
        <p className="mt-4 flex gap-2 rounded-lg border border-neutral-800 bg-sunken/60 p-3 text-xs text-neutral-400" data-testid={`automation-unavailable-${item.key}`}><Lock className="mt-0.5 size-3.5 shrink-0" />{item.unavailable_reason}</p>
      ) : (
        <>
          {!item.entitled && (
            <div className="mt-4 rounded-lg border border-teal-500/30 bg-teal-500/[0.07] p-3 text-xs text-teal-100" data-testid={`automation-upgrade-${item.key}`}>
              {item.enabled ? `Paused: your plan no longer includes this. It restarts automatically on ${item.required_plan} or higher.` : `Included in ${item.required_plan} and higher plans.`}
              {canManage && <Link to="/app/settings?tab=billing" className="ml-1 font-medium text-teal-200 underline-offset-2 hover:underline">{trial ? (trial.trial_days === 30 ? `Try ${trial.name} free for 1 month` : `Try ${trial.name} free for ${trial.trial_days} days`) : "See plans"}</Link>}
            </div>
          )}
          {item.key === "payment_reminders" && item.entitled && <ReminderChannels item={item} canManage={canManage} />}
          {item.key === "payment_reminders" && item.enabled && <ContactEmail key={item.contact_email ?? ""} item={item} canManage={canManage} />}
          <div className="mt-auto pt-4">
            <p className={cn("flex items-center gap-1.5 text-[12px] font-medium", on ? "text-mint-300" : item.state === "paused" ? "text-amber-300" : "text-neutral-500")} data-testid={`automation-state-${item.key}`}>
              {item.state === "paused" && <PauseCircle className="size-3.5" />}{nextRunText(item)}
            </p>
            <p className="mt-1 text-[11px] text-neutral-500" data-testid={`automation-stats-${item.key}`}>
              {item.sent_30d} sent{item.failed_30d ? ` · ${item.failed_30d} failed` : ""} in the last 30 days{item.last_run ? ` · last run: ${item.last_run.summary}` : ""}
            </p>
            <Button variant="outline" size="sm" className="mt-3 gap-1.5" onClick={() => onPreview(item.key as AutomationKey)} data-testid={`automation-preview-${item.key}`}><Eye className="size-3.5" /> Preview email</Button>
          </div>
        </>
      )}
      {item.key === "payment_reminders" && confirming && <EnableRemindersDialog item={item} open={confirming} onClose={() => setConfirming(false)} />}
    </motion.div>
  );
}

function NextRunOutcome({ r }: { r: UpcomingReminder }) {
  const lines: { key: string; ok: boolean; text: string }[] = [];
  if (r.email_send) lines.push({ key: "email", ok: true, text: "Email" });
  else if (r.email_reason) lines.push({ key: "email", ok: false, text: `Email held: ${r.email_reason}` });
  if (r.whatsapp_used) {
    if (r.whatsapp_send) lines.push({ key: "wa", ok: true, text: `WhatsApp to ${r.whatsapp_label}` });
    else if (r.whatsapp_reason) lines.push({ key: "wa", ok: false, text: `WhatsApp held: ${r.whatsapp_reason}` });
  }
  if (!lines.length) return <span className="text-neutral-400">{r.reason ?? "Already sent"}</span>;
  return (
    <div className="flex flex-col gap-0.5">
      {lines.map((line) => (
        <span key={line.key} className={cn("flex items-start gap-1.5 text-xs", line.ok ? "text-emerald-300" : "text-amber-200/90")} data-testid={`upcoming-${r.number}-${line.key}`}>
          {line.key === "wa" ? <MessageCircle className="mt-0.5 size-3 shrink-0" /> : <Mail className="mt-0.5 size-3 shrink-0" />}{line.text}
        </span>
      ))}
    </div>
  );
}

function UpcomingPanel() {
  const upcoming = useUpcomingReminders(true);
  const data = upcoming.data;
  if (!data) return null;
  return (
    <Panel className="mt-6 p-0" testId="upcoming-reminders">
      <div className="px-5 pt-5">
        <PanelTitle title="Next payment reminder run" sub={`${formatDateTimeIST(data.run_at).split(",")[0]} at 9:00 AM IST · ${data.sending} to send · ${data.held} held back`} />
      </div>
      {data.items.length === 0 ? <p className="px-5 pb-5 text-sm text-neutral-400">No invoices reach a reminder stage at the next run.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-y border-neutral-800 text-left text-xs text-neutral-500"><th className="px-5 py-2 font-medium">Invoice</th><th className="px-3 py-2 font-medium">Stage</th><th className="px-3 py-2 text-right font-medium">Balance</th><th className="px-5 py-2 font-medium">At the next run</th></tr></thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.invoice_id} className="border-b border-neutral-800/70 last:border-0" data-testid={`upcoming-${r.number}`}>
                  <td className="px-5 py-2.5"><p className="text-neutral-100">{r.customer_name}</p><p className="font-mono text-[11px] text-neutral-500">{r.number} · {r.email || "no email"}</p></td>
                  <td className="px-3 py-2.5 text-neutral-300">{r.stage_label}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-neutral-200">{formatINR(r.balance_paise)}</td>
                  <td className="px-5 py-2.5"><NextRunOutcome r={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function deliveryLabel(d: DeliveryOut): string {
  if (d.channel === "whatsapp" && d.status === "sent" && (d.wa_status === "delivered" || d.wa_status === "read")) return d.wa_status === "read" ? "Read" : "Delivered";
  return deliveryStyle[d.status].label;
}

function ActivityPanel() {
  const activity = useAutomationActivity();
  const data = activity.data;
  return (
    <Panel className="mt-6 p-0" testId="automation-activity-log">
      <div className="px-5 pt-5"><PanelTitle title="Delivery log" sub="Every automatic email and WhatsApp message. Failed sends are retried after 5 min, 30 min and 2 h." /></div>
      {!data ? <p className="px-5 pb-5 text-sm text-neutral-400">Loading…</p> : data.deliveries.length === 0 && data.runs.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-neutral-400" data-testid="automation-activity-empty">Nothing yet. Runs happen at 9:00 AM IST; each email and WhatsApp message will appear here with its delivery status.</p>
      ) : (
        <div className="divide-y divide-neutral-800/80">
          {data.deliveries.map((d) => {
            const style = deliveryStyle[d.status];
            const S = d.channel === "whatsapp" && d.status === "sent" && d.wa_status && d.wa_status !== "sent" ? CheckCheck : style.icon;
            const label = deliveryLabel(d);
            return (
              <div key={d.id} className="flex items-start gap-3 px-5 py-3" data-testid={`delivery-${d.id}`}>
                <S className={cn("mt-0.5 size-4 shrink-0", style.tone, d.status === "sending" && "animate-spin")} />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm text-neutral-100">{d.subject}</p>
                  <p className="flex items-center gap-1.5 break-all text-xs text-neutral-400">
                    {d.channel === "whatsapp" ? <MessageCircle className="size-3 shrink-0" /> : <Mail className="size-3 shrink-0" />}
                    {d.channel === "whatsapp" ? "WhatsApp to" : "To"} {d.to}
                  </p>
                  {(d.detail || d.attempts > 1 || d.next_attempt_at) && (
                    <p className="mt-0.5 text-xs text-neutral-500">
                      {label}{d.attempts > 1 ? ` after ${d.attempts} attempts` : ""}{d.detail ? ` · ${d.detail}` : ""}{d.next_attempt_at ? ` · retrying ${formatDateTimeIST(d.next_attempt_at)}` : ""}
                    </p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <p className={cn("text-xs", style.tone, d.wa_status === "read" && "text-sky-300")}>{label}</p>
                  <p className="font-mono text-[11px] text-neutral-500">{formatDateTimeIST(d.sent_at ?? d.created_at).replace(" IST", "")}</p>
                </div>
              </div>
            );
          })}
          {data.runs.slice(0, 7).map((r) => (
            <div key={`${r.job}-${r.period}`} className="flex items-start gap-3 px-5 py-3 text-xs" data-testid={`run-${r.job}-${r.period}`}>
              <RotateCw className={cn("mt-0.5 size-4 shrink-0", r.status === "failed" ? "text-red-300" : "text-neutral-500")} />
              <p className="min-w-0 flex-1 text-neutral-400"><span className="text-neutral-300">{r.job === "daily" ? "Daily run" : "Weekly run"}</span> · {r.summary}</p>
              <p className="shrink-0 font-mono text-[11px] text-neutral-500">{formatDateTimeIST(r.at).replace(" IST", "")}</p>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

export default function Automations() {
  const role = useMe().data?.user.role;
  const allowed = role === "owner" || role === "admin" || role === "accountant";
  const list = useAutomations(allowed);
  const [preview, setPreview] = useState<AutomationKey | null>(null);
  const remindersOn = list.data?.items.some((i) => i.key === "payment_reminders" && i.state === "on");

  return (
    <div>
      <PageHeader
        eyebrow="AI Automation Agent"
        title="Automations"
        description="Emails and WhatsApp reminders that go out on their own at 9:00 AM IST. Every amount and date comes straight from your records, and nothing is sent once it's no longer needed."
      />
      {!allowed ? (
        <Panel testId="automations-restricted"><p className="text-sm text-neutral-400">Automations include amounts your customers owe, so they're managed by the business owner, admins and accountants.</p></Panel>
      ) : list.isError ? (
        <Panel testId="automations-error"><p className="text-sm text-red-300">{errorMessage(list.error)}</p></Panel>
      ) : !list.data ? (
        <Panel testId="automations-loading"><p className="text-sm text-neutral-400">Loading automations…</p></Panel>
      ) : (
        <>
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-neutral-800 bg-sunken/60 p-3 text-xs text-neutral-400" data-testid="automations-trust-note">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-300" />
            <p>Customer emails carry an unsubscribe link and your reply-to address. WhatsApp reminders go only to customers who agreed, and a reply of STOP ends them. Reminders stop the moment an invoice is paid, wait 3 days after any reminder you log yourself, and are capped at 50 a day per channel.{!list.data.can_manage && " Only owners and admins can switch automations on or off."}</p>
          </div>
          <motion.div variants={stagger} initial="hidden" animate="show" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.data.items.map((item) => (
              <AutomationCard key={item.key} item={item} canManage={list.data.can_manage} canStartTrial={list.data.can_start_trial} onPreview={setPreview} />
            ))}
          </motion.div>
          <WhatsAppPanel />
          {remindersOn && <UpcomingPanel />}
          <ActivityPanel />
        </>
      )}
      <EmailPreviewDialog automation={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
