import { useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, LifeBuoy, Loader2, MessageSquarePlus, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PageHeader, Panel, PanelTitle } from "@/components/common";
import { SimpleSelect } from "@/components/fields";
import { apiPost } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { CATEGORY_OPTIONS, STATUS_LABEL, SUPPORT_KEY, useTicket, useTickets } from "@/lib/support";
import type { Ticket, TicketCategory } from "@/lib/support";
import { formatDateTimeIST, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const inputCls = "w-full rounded-lg border border-neutral-300 bg-sunken px-3 py-2 text-sm text-neutral-900 outline-none placeholder:text-neutral-500 focus:border-brand-500/60";
const STATUS_TONE = { open: "bg-amber-500/15 text-amber-800", waiting: "bg-brand-500/15 text-brand-800", closed: "bg-neutral-500/15 text-neutral-700" };

function NewTicket({ onCreated, onCancel, initialCategory = "question" }: { onCreated: (t: Ticket) => void; onCancel: () => void; initialCategory?: TicketCategory }) {
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<TicketCategory>(initialCategory);
  const [message, setMessage] = useState("");
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: () => apiPost<Ticket>("/support/tickets", { subject: subject.trim(), category, message: message.trim() }),
    onSuccess: (t) => { void qc.invalidateQueries({ queryKey: SUPPORT_KEY }); toast.success(`Request ${t.number} sent`, { description: "We usually reply within one working day." }); onCreated(t); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (subject.trim().length >= 5 && message.trim().length >= 10) create.mutate(); };
  return (
    <Panel testId="support-new">
      <PanelTitle title="Contact MAXIMUMOS support" sub="Tell us what happened. Please don't share passwords or full card numbers." />
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-[1fr_220px]">
          <label className="text-xs text-neutral-600">Subject
            <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} className={cn(inputCls, "mt-1")} placeholder="e.g. Reminder emails are not reaching a customer" data-testid="support-subject" />
          </label>
          <div className="text-xs text-neutral-600">Topic
            <SimpleSelect value={category} onChange={(v) => setCategory(v as TicketCategory)} options={CATEGORY_OPTIONS} testId="support-category" className="mt-1 h-[38px]" />
          </div>
        </div>
        <label className="text-xs text-neutral-600">Message
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={4000} rows={6} className={cn(inputCls, "mt-1 resize-y")} placeholder="What were you trying to do, and what did you see?" data-testid="support-message" />
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} data-testid="support-new-cancel">Cancel</Button>
          <Button type="submit" disabled={create.isPending || subject.trim().length < 5 || message.trim().length < 10} className="gap-1.5 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="support-submit">
            {create.isPending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Send to support
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const { data: t, isPending, isError, error } = useTicket(id);
  const [reply, setReply] = useState("");
  const qc = useQueryClient();
  const send = useMutation({
    mutationFn: () => apiPost<Ticket>(`/support/tickets/${id}/reply`, { message: reply.trim() }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: SUPPORT_KEY }); setReply(""); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const close = useMutation({
    mutationFn: () => apiPost<Ticket>(`/support/tickets/${id}/close`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: SUPPORT_KEY }); toast.success("Request closed"); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Panel testId="support-thread">
      <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1.5 text-xs text-neutral-600 hover:text-neutral-800" data-testid="support-back"><ArrowLeft className="size-3.5" /> All requests</button>
      {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
      {isError && <p className="text-sm text-red-700">{errorMessage(error)}</p>}
      {t && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-neutral-900" data-testid="support-thread-subject">{t.subject}</h2>
            <span className="tabular-nums text-xs text-neutral-500">{t.number}</span>
            <span className={cn("rounded-full px-2 py-0.5 text-xs", STATUS_TONE[t.status])} data-testid="support-thread-status">{STATUS_LABEL[t.status]}</span>
          </div>
          <ol className="mt-4 flex flex-col gap-3" data-testid="support-messages">
            {t.messages.map((m) => (
              <li key={m.id} className={cn("max-w-[44rem] rounded-xl border p-3.5 text-sm", m.author === "support" ? "border-brand-500/30 bg-brand-500/[0.06]" : "ml-auto border-neutral-200 bg-sunken")} data-testid={`support-message-${m.author}`}>
                <p className="mb-1 text-xs text-neutral-600">{m.author === "support" ? "MAXIMUMOS support" : m.author_name || "You"} · {formatDateTimeIST(m.at)}</p>
                <p className="whitespace-pre-wrap text-neutral-800">{m.text}</p>
              </li>
            ))}
          </ol>
          <form onSubmit={(e) => { e.preventDefault(); if (reply.trim()) send.mutate(); }} className="mt-4 flex flex-col gap-2">
            <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} maxLength={4000} className={cn(inputCls, "resize-y")} placeholder={t.status === "closed" ? "Write to reopen this request" : "Write a reply"} data-testid="support-reply" />
            <div className="flex flex-wrap justify-end gap-2">
              {t.status !== "closed" && <Button type="button" variant="outline" size="sm" disabled={close.isPending} onClick={() => close.mutate()} data-testid="support-close">Mark as solved</Button>}
              <Button type="submit" size="sm" disabled={!reply.trim() || send.isPending} className="gap-1.5 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="support-reply-send"><Send className="size-3.5" /> Send</Button>
            </div>
          </form>
        </>
      )}
    </Panel>
  );
}

export default function Support() {
  const me = useMe().data;
  const [params, setParams] = useSearchParams();
  const open = params.get("ticket");
  // Settings → Data & privacy links here with ?new=privacy to open a privacy request straight away.
  const preset = CATEGORY_OPTIONS.find((o) => o.value === params.get("new"))?.value;
  const [creating, setCreating] = useState(!!preset);
  const { data: tickets, isPending } = useTickets();
  const show = (id: string | null) => setParams(id ? { ticket: id } : {}, { replace: false });
  const mineOnly = me && me.user.role !== "owner" && me.user.role !== "admin";

  return (
    <div>
      <PageHeader eyebrow="Help" title="Help & support" description="Ask MAXIMUMOS support about billing, problems or ideas. Replies arrive here, in the bell and by email."
        actions={!creating && !open ? <Button onClick={() => setCreating(true)} className="gap-1.5 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="support-new-button"><MessageSquarePlus className="size-4" /> New request</Button> : undefined} />
      {creating && <NewTicket initialCategory={preset} onCancel={() => setCreating(false)} onCreated={(t) => { setCreating(false); show(t.id); }} />}
      {open && !creating && <Thread id={open} onBack={() => show(null)} />}
      {!open && !creating && (
        <Panel testId="support-list">
          <PanelTitle title="Your requests" sub={mineOnly ? "Requests you opened" : "Every request from this business"} />
          {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
          {tickets && tickets.length === 0 && (
            <div className="rounded-xl border border-dashed border-neutral-200 p-6 text-center" data-testid="support-empty">
              <LifeBuoy className="mx-auto size-6 text-neutral-500" />
              <p className="mt-2 text-sm text-neutral-700">No requests yet.</p>
              <p className="mt-1 text-xs text-neutral-500">Stuck on something? Start a new request and a person from MAXIMUMOS will reply.</p>
            </div>
          )}
          {tickets && tickets.length > 0 && (
            <ul className="divide-y divide-neutral-200/80">
              {tickets.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => show(t.id)} className="flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left" data-testid={`support-row-${t.number}`}>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-sm text-neutral-900">{t.unread_by_customer && <span className="size-2 rounded-full bg-brand-600" aria-label="New reply" />}{t.subject}</span>
                      <span className="text-xs text-neutral-500">{t.number} · {t.requester_name} · updated {timeAgo(t.updated_at)}</span>
                    </span>
                    <span className={cn("rounded-full px-2 py-0.5 text-xs", STATUS_TONE[t.status])}>{STATUS_LABEL[t.status]}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}
