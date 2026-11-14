import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Send, StickyNote } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AdminHeader, Box, Pill } from "@/components/admin/AdminUI";
import { errorMessage } from "@/lib/auth";
import { ADMIN_KEY, adminPost, useAdminQuery } from "@/lib/admin";
import type { AdminTicket } from "@/lib/admin";
import { formatDateTimeIST, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS_LABEL = { open: "Needs a reply", waiting: "Waiting on customer", closed: "Closed" };

function Thread({ id }: { id: string }) {
  const qc = useQueryClient();
  const { data: t, isPending } = useAdminQuery<AdminTicket>(`ticket-${id}`, `/tickets/${id}`);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (internal: boolean, status?: string) => {
    setBusy(true);
    try {
      await adminPost(`/tickets/${id}/reply`, { message: text.trim(), internal, ...(status ? { status } : {}) });
      setText("");
      toast.success(internal ? "Note saved" : "Reply sent to the customer");
      await qc.invalidateQueries({ queryKey: ADMIN_KEY });
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const setStatus = async (status: string) => {
    try { await adminPost(`/tickets/${id}/status`, { status }); await qc.invalidateQueries({ queryKey: ADMIN_KEY }); } catch (e) { toast.error(errorMessage(e)); }
  };
  if (isPending || !t) return <p className="text-sm text-neutral-500">Loading…</p>;
  return (
    <div data-testid="admin-ticket">
      <Link to="/admin/support" className="mb-4 inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-neutral-200"><ArrowLeft className="size-3.5" /> Support inbox</Link>
      <AdminHeader title={t.subject} sub={`${t.number} · ${t.category} · ${t.requester_name} (${t.requester_email}) · ${t.org_name} on ${t.org_plan}`}
        right={<div className="flex flex-wrap items-center gap-2"><Pill value={t.status} label={STATUS_LABEL[t.status]} testId="admin-ticket-status" />
          {t.status !== "closed" ? <Button size="sm" variant="outline" onClick={() => void setStatus("closed")} data-testid="admin-ticket-close">Close</Button>
            : <Button size="sm" variant="outline" onClick={() => void setStatus("open")}>Reopen</Button>}
          <Link to={`/admin/businesses/${t.org_id}`} className="text-xs text-amber-300 hover:text-amber-200">Open business</Link></div>} />
      <ol className="flex flex-col gap-3" data-testid="admin-ticket-messages">
        {t.messages.map((m) => (
          <li key={m.id} className={cn("max-w-3xl rounded-xl border p-3.5 text-sm", m.internal ? "border-amber-500/30 bg-amber-500/[0.06]" : m.author === "support" ? "ml-auto border-mint-500/30 bg-mint-500/[0.06]" : "border-neutral-800 bg-sunken")}>
            <p className="mb-1 text-[11px] text-neutral-400">{m.internal ? "Internal note · " : ""}{m.author === "support" ? m.author_name : m.author_name || "Customer"} · {formatDateTimeIST(m.at)}</p>
            <p className="whitespace-pre-wrap text-neutral-200">{m.text}</p>
          </li>
        ))}
      </ol>
      <Box className="mt-4">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={4000} placeholder="Write a reply (the customer gets it in the app and by email) or an internal note"
          className="w-full rounded-lg border border-neutral-700 bg-sunken px-3 py-2 text-sm text-neutral-100 outline-none focus:border-amber-400/60" data-testid="admin-ticket-text" />
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" disabled={busy || !text.trim()} onClick={() => void send(true)} className="gap-1.5" data-testid="admin-ticket-note"><StickyNote className="size-3.5" /> Internal note</Button>
          <Button size="sm" variant="outline" disabled={busy || !text.trim()} onClick={() => void send(false, "closed")} data-testid="admin-ticket-reply-close">Reply & close</Button>
          <Button size="sm" disabled={busy || !text.trim()} onClick={() => void send(false)} className="gap-1.5 bg-amber-400 text-canvas hover:bg-amber-300" data-testid="admin-ticket-reply"><Send className="size-3.5" /> Reply</Button>
        </div>
      </Box>
    </div>
  );
}

export default function AdminSupport() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState("open");
  const { data, isPending } = useAdminQuery<AdminTicket[]>(`tickets-${status}`, `/tickets?status=${status}`, !id);
  if (id) return <Thread id={id} />;
  return (
    <div>
      <AdminHeader title="Support inbox" sub="Requests businesses send from Help & support. Replies reach them in the app and by email." />
      <Box testId="admin-support">
        <div className="mb-4 flex flex-wrap gap-1">
          {(["open", "waiting", "closed", "all"] as const).map((s) => (
            <button key={s} type="button" onClick={() => setStatus(s)} data-testid={`admin-tickets-${s}`}
              className={cn("rounded-full border px-3 py-1 text-xs capitalize", status === s ? "border-amber-400/60 bg-amber-400/10 text-amber-100" : "border-neutral-700 text-neutral-400")}>{s === "open" ? "Needs a reply" : s === "waiting" ? "Waiting on customer" : s}</button>
          ))}
        </div>
        {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
        {data && data.length === 0 && <p className="text-sm text-neutral-500" data-testid="admin-tickets-empty">Nothing here.</p>}
        <ul className="divide-y divide-neutral-800">
          {data?.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => navigate(`/admin/support/${t.id}`)} className="flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left" data-testid={`admin-ticket-row-${t.number}`}>
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-sm text-neutral-100">{t.unread_by_support && <span className="size-2 rounded-full bg-amber-400" />}{t.subject}</span>
                  <span className="text-[11px] text-neutral-500">{t.number} · {t.org_name} ({t.org_plan}) · {t.requester_name} · {timeAgo(t.updated_at)}{t.assigned_to ? ` · ${t.assigned_to}` : ""}</span>
                </span>
                <Pill value={t.status} label={STATUS_LABEL[t.status]} />
              </button>
            </li>
          ))}
        </ul>
      </Box>
    </div>
  );
}
