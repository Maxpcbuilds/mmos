import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BadgeIndianRupee, BellRing, Copy, Mail, MessageCircle, Phone, Sparkles, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Panel, PanelTitle, StatusBadge } from "@/components/common";
import { Field, SimpleSelect, inputCls } from "@/components/fields";
import { apiPost } from "@/lib/api";
import { errorMessage } from "@/lib/auth";
import { ASSISTANT_KEY, useAIUsage } from "@/lib/assistant";
import { FINANCE_KEY, useReminderQueue } from "@/lib/finance";
import type { InvoiceOut, ReminderChannel, ReminderDraftIn, ReminderDraftOut, ReminderItem, ReminderLogIn, ReminderTone } from "@/lib/finance";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";

const CHANNEL_OPTIONS: { value: ReminderChannel; label: string }[] = [
  { value: "whatsapp", label: "WhatsApp" }, { value: "email", label: "Email" }, { value: "phone", label: "Phone call" }, { value: "sms", label: "SMS" }, { value: "other", label: "Other" },
];
const TONE_OPTIONS: { value: ReminderTone; label: string }[] = [{ value: "friendly", label: "Friendly" }, { value: "firm", label: "Polite but firm" }];
const channelLabel = (channel: ReminderChannel) => CHANNEL_OPTIONS.find((o) => o.value === channel)?.label ?? channel;

function DueBadge({ days }: { days: number }) {
  const label = days > 0 ? `${days} day${days === 1 ? "" : "s"} overdue` : days === 0 ? "Due today" : `Due in ${-days} day${days === -1 ? "" : "s"}`;
  return (
    <span className={cn("rounded-full px-2 py-0.5 font-mono text-[10.5px] whitespace-nowrap", days > 30 ? "bg-red-500/15 text-red-200" : days > 0 ? "bg-red-500/10 text-red-300" : "bg-amber-500/10 text-amber-300")} data-testid="reminder-due-badge">
      {label}
    </span>
  );
}

function ReminderDialog({ item, onClose }: { item: ReminderItem | null; onClose: () => void }) {
  const qc = useQueryClient();
  const usage = useAIUsage().data;
  const [tone, setTone] = useState<ReminderTone>("friendly");
  const [draft, setDraft] = useState<ReminderDraftOut | null>(null);
  const [text, setText] = useState("");
  const [channel, setChannel] = useState<ReminderChannel>("whatsapp");
  const [note, setNote] = useState("");
  // The parent keys this dialog by invoice, so closing and reopening always starts fresh.
  const close = onClose;

  const generate = useMutation({
    mutationFn: (body: ReminderDraftIn) => apiPost<ReminderDraftOut>(`/finance/invoices/${item?.invoice_id}/reminder-draft`, body),
    onSuccess: (out) => { setDraft(out); setText(out.text); void qc.invalidateQueries({ queryKey: [...ASSISTANT_KEY, "usage"] }); },
  });
  const log = useMutation({
    mutationFn: (body: ReminderLogIn) => apiPost<InvoiceOut>(`/finance/invoices/${item?.invoice_id}/reminders`, body),
    onSuccess: (invoice) => { void qc.invalidateQueries({ queryKey: FINANCE_KEY }); toast.success("Reminder logged", { description: `${invoice.number} · ${channelLabel(channel)}` }); close(); },
  });
  if (!item) return null;

  const copy = () => {
    navigator.clipboard.writeText(text).then(
      () => toast.success("Reminder copied"),
      () => toast.error("Couldn't copy automatically. Select the text and copy it manually."),
    );
  };
  const whatsapp = item.phone ? `https://wa.me/91${item.phone}?text=${encodeURIComponent(text)}` : null;
  const email = item.email ? `mailto:${item.email}?subject=${encodeURIComponent(`Payment reminder: invoice ${item.number}`)}&body=${encodeURIComponent(text)}` : null;
  const aiHint = !usage ? "" : !usage.configured ? "AI isn't connected, so the standard template will be used." : usage.requests_remaining > 0 ? `Uses 1 AI request · ${usage.requests_remaining} left this month.` : "No AI requests left this month, so the standard template will be used.";

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-neutral-800 bg-sunken sm:max-w-xl" data-testid="reminder-dialog">
        <DialogHeader>
          <DialogTitle className="text-neutral-50">Payment reminder · {item.customer_name}</DialogTitle>
          <DialogDescription>{item.number} · balance {formatINR(item.balance_paise)} · due {formatDate(item.due_date)}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Tone" htmlFor="reminder-tone" className="min-w-44 flex-1">
              <SimpleSelect id="reminder-tone" value={tone} onChange={(value) => setTone(value as ReminderTone)} options={TONE_OPTIONS} testId="reminder-tone-select" />
            </Field>
            <Button type="button" onClick={() => generate.mutate({ tone })} disabled={generate.isPending} className="h-10 gap-1.5 bg-mint-400 text-canvas hover:bg-mint-300" data-testid="reminder-generate-button">
              <Wand2 className="size-4" /> {generate.isPending ? "Drafting…" : draft ? "Redraft" : "Draft message"}
            </Button>
          </div>
          {aiHint && <p className="-mt-2 text-[11px] text-neutral-500" data-testid="reminder-ai-hint">{aiHint}</p>}
          {generate.isError && <p className="text-xs text-red-300" data-testid="reminder-draft-error">{errorMessage(generate.error)}</p>}

          {draft && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5", draft.source === "ai" ? "border-teal-500/40 bg-teal-500/10 text-teal-200" : "border-neutral-600 bg-neutral-800/60 text-neutral-300")} data-testid="reminder-draft-source">
                  {draft.source === "ai" ? <><Sparkles className="size-3" /> AI draft · facts checked</> : "Standard template"}
                </span>
                {draft.notice && <span className="text-amber-300/90" data-testid="reminder-draft-notice">{draft.notice}</span>}
              </div>
              <Field label="Message (edit before sending)" htmlFor="reminder-text">
                <textarea id="reminder-text" value={text} onChange={(event) => setText(event.target.value)} rows={9} className={cn(inputCls, "h-auto min-h-40 py-2 leading-relaxed")} data-testid="reminder-text-input" />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={copy} data-testid="reminder-copy-button"><Copy /> Copy</Button>
                {whatsapp && <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-500/40 px-2.5 text-[0.8rem] text-emerald-200 hover:bg-emerald-500/10" data-testid="reminder-whatsapp-link"><MessageCircle className="size-3.5" /> Open in WhatsApp</a>}
                {email && <a href={email} className="inline-flex h-7 items-center gap-1 rounded-lg border border-neutral-700 px-2.5 text-[0.8rem] text-neutral-200 hover:bg-neutral-800" data-testid="reminder-email-link"><Mail className="size-3.5" /> Open in email</a>}
              </div>
              <p className="text-[11px] text-neutral-500">MAXIMUMOS doesn't send anything automatically. Send the message yourself, then log it below so your team can see it.</p>
            </>
          )}

          <div className="grid gap-3 border-t border-neutral-800 pt-4 sm:grid-cols-2">
            <Field label="Sent via" htmlFor="reminder-channel">
              <SimpleSelect id="reminder-channel" value={channel} onChange={(value) => setChannel(value as ReminderChannel)} options={CHANNEL_OPTIONS} testId="reminder-channel-select" />
            </Field>
            <Field label="Note (optional)" htmlFor="reminder-note">
              <input id="reminder-note" value={note} maxLength={240} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Promised payment by Friday" className={inputCls} data-testid="reminder-note-input" />
            </Field>
          </div>
          {log.isError && <p className="text-xs text-red-300" data-testid="reminder-log-error">{errorMessage(log.error)}</p>}
        </div>
        <DialogFooter className="bg-transparent">
          <Button type="button" variant="outline" onClick={close} data-testid="reminder-cancel">Cancel</Button>
          <Button type="button" disabled={log.isPending} onClick={() => log.mutate({ channel, note: note.trim() })} className="bg-mint-400 text-canvas hover:bg-mint-300" data-testid="reminder-log-button">
            <BellRing className="size-4" /> {log.isPending ? "Saving…" : "Log reminder as sent"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PaymentReminders({ onRecordPayment }: { onRecordPayment: (invoiceId: string) => void }) {
  const { data: queue, isPending, isError, error } = useReminderQueue();
  const [active, setActive] = useState<ReminderItem | null>(null);
  const items = queue?.items ?? [];

  return (
    <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
      <Panel className="p-0" testId="reminder-queue">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-800 p-4">
          <PanelTitle title="Payment reminders" sub={queue ? `Overdue and due within ${queue.due_soon_window_days} days · as of ${formatDate(queue.as_of)}` : "Overdue and due-soon invoices"} />
          {queue && (
            <div className="flex flex-wrap gap-2 font-mono text-[11px] whitespace-nowrap">
              <span className="rounded-full bg-red-500/10 px-2.5 py-1 text-red-300" data-testid="reminder-overdue-total">{queue.overdue_count} overdue · {formatINR(queue.overdue_paise)}</span>
              <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-amber-300" data-testid="reminder-due-soon-total">{queue.due_soon_count} due soon · {formatINR(queue.due_soon_paise)}</span>
            </div>
          )}
        </div>
        <div className="divide-y divide-neutral-800/80">
          {isPending && <p className="p-8 text-center text-sm text-neutral-500" data-testid="reminders-loading">Loading reminders…</p>}
          {isError && <p className="p-8 text-center text-sm text-red-300">{errorMessage(error)}</p>}
          {items.map((item) => (
            <div key={item.invoice_id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap" data-testid={`reminder-row-${item.invoice_id}`}>
              <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-sm text-neutral-100">{item.customer_name}</p>
                  <DueBadge days={item.days_overdue} />
                </div>
                <p className="font-mono text-[11px] text-neutral-500">{item.number} · due {formatDate(item.due_date)}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-neutral-500">
                  <span data-testid={`reminder-last-${item.invoice_id}`}>{item.last_reminder_on ? `Reminded ${formatDate(item.last_reminder_on)} via ${channelLabel(item.last_reminder_channel ?? "other")}${item.reminder_count > 1 ? ` · ${item.reminder_count} total` : ""}` : "Not reminded yet"}</span>
                  {item.phone && <span className="inline-flex items-center gap-1"><Phone className="size-3" /> {item.phone}</span>}
                </p>
              </div>
              <StatusBadge status={item.status} />
              <div className="ml-auto text-right sm:ml-0 sm:w-32">
                <p className="font-mono text-sm text-neutral-100">{formatINR(item.balance_paise)}</p>
                {item.balance_paise !== item.total_paise && <p className="font-mono text-[10px] text-neutral-500">of {formatINR(item.total_paise)}</p>}
              </div>
              <div className="flex items-center gap-1">
                <Button variant="outline" size="sm" onClick={() => setActive(item)} data-testid={`reminder-open-${item.invoice_id}`}><BellRing /> Remind</Button>
                <Button variant="ghost" size="icon-sm" onClick={() => onRecordPayment(item.invoice_id)} aria-label="Record payment" data-testid={`reminder-payment-${item.invoice_id}`}><BadgeIndianRupee className="size-4" /></Button>
              </div>
            </div>
          ))}
          {!isPending && !isError && items.length === 0 && (
            <div className="p-8 text-center" data-testid="reminder-queue-empty">
              <p className="text-sm text-neutral-300">Nothing to chase right now.</p>
              <p className="mt-1 text-xs text-neutral-500">Sent invoices appear here when they're overdue or due within a week.</p>
            </div>
          )}
        </div>
      </Panel>
      <Panel testId="reminder-guidance">
        <PanelTitle title="How reminders work" sub="You stay in control of every message" />
        <ol className="flex list-decimal flex-col gap-2 pl-4 text-sm leading-relaxed text-neutral-400">
          <li>Pick an invoice and draft a message. The AI writes the wording; the invoice number, balance and due date come from your records and are checked before you see them.</li>
          <li>Edit if you like, then send it by WhatsApp, email or a call.</li>
          <li>Log the reminder so your team knows who was contacted and when.</li>
        </ol>
        <p className="mt-4 text-xs text-neutral-500" data-testid="reminder-automation-hint">Prefer it automatic? Switch on <Link to="/app/automations" className="text-mint-300 hover:text-mint-200">payment reminder emails</Link> and customers are emailed at 9:00 AM IST before and after the due date — automatic reminders are logged here too.</p>
      </Panel>
      <ReminderDialog key={active?.invoice_id ?? "none"} item={active} onClose={() => setActive(null)} />
    </div>
  );
}
