import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Eye, Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AdminHeader, Box, Pill, ReasonDialog, Table, useAdmin } from "@/components/admin/AdminUI";
import type { ReasonField } from "@/components/admin/AdminUI";
import { ApiError } from "@/lib/api";
import { ADMIN_KEY, adminPost, can, useAdminQuery } from "@/lib/admin";
import type { OrgDetail } from "@/lib/admin";
import { formatDate, formatDateTimeIST, formatINR } from "@/lib/format";

type Action = { key: string; label: string; title: string; description: string; confirm: string; danger?: boolean; fields?: ReasonField[]; path: string; body?: (v: Record<string, string>) => object };
const tomorrowPlus = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
const USAGE_LABEL: Record<string, string> = { users: "Team members", customers: "Customers", invoices_per_month: "Invoices this month", ai_requests_per_month: "AI requests this month" };

export default function AdminBusiness() {
  const { id = "" } = useParams();
  const admin = useAdmin();
  const qc = useQueryClient();
  const access = useAdminQuery<{ active: boolean; name: string; expires_at: string | null }>(`org-access-${id}`, `/organizations/${id}/access`);
  const detail = useAdminQuery<OrgDetail>(`org-${id}`, `/organizations/${id}`, access.data?.active === true);
  const [action, setAction] = useState<Action | null>(null);
  const [opening, setOpening] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ADMIN_KEY });
  const needsReason = access.data?.active === false || (detail.error instanceof ApiError && detail.error.status === 403);

  if (access.isPending || (access.data?.active && detail.isPending)) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (access.isError) return <p className="text-sm text-red-700">Business not found.</p>;
  if (needsReason || !detail.data) {
    return (
      <div>
        <Link to="/admin/businesses" className="mb-4 inline-flex items-center gap-1.5 text-xs text-neutral-600 hover:text-neutral-800"><ArrowLeft className="size-3.5" /> Businesses</Link>
        <Box testId="admin-org-locked">
          <Lock className="size-6 text-amber-700" />
          <h1 className="mt-3 text-lg font-semibold text-neutral-900">Open {access.data?.name || "this business"}</h1>
          <p className="mt-1 max-w-xl text-sm text-neutral-600">Business data is private. Your reason is saved in the audit log and the business sees "MAXIMUMOS support opened your business details" with it. Access lasts 30 minutes and is read-only.</p>
          <Button onClick={() => setOpening(true)} className="mt-4 gap-1.5 bg-amber-600 text-on-fill hover:bg-amber-700" data-testid="admin-org-open"><Eye className="size-4" /> Open with a reason</Button>
          {!needsReason && detail.isError && <p className="mt-3 text-xs text-red-700">{(detail.error as Error).message}</p>}
        </Box>
        <ReasonDialog open={opening} title="Why are you opening this business?" description="For example: “Ticket T-00012 — reminder emails not arriving”." confirm="Open for 30 minutes"
          onClose={() => setOpening(false)} onSubmit={async (v) => { await adminPost(`/organizations/${id}/access`, { reason: v.reason }); await access.refetch(); }} testId="admin-access-dialog" />
      </div>
    );
  }
  const d = detail.data;
  const sub = d.subscription;
  const run = (a: Action) => setAction(a);
  const actions: Action[] = [];
  if (can(admin.role, "suspend")) {
    actions.push(d.suspension
      ? { key: "restore", label: "Restore", title: `Restore ${d.name}`, description: "The team gets full access again; automatic emails and payment pages resume.", confirm: "Restore", path: `/organizations/${id}/restore` }
      : { key: "suspend", label: "Suspend", title: `Suspend ${d.name}`, description: "The team can still sign in, read the notice and contact support. Everything else, automatic emails and customer payment pages stop until you restore it.",
          confirm: "Suspend business", danger: true, path: `/organizations/${id}/suspend`, fields: [{ key: "message", label: "Message shown to the business (optional)", type: "text" }] });
  }
  if (can(admin.role, "billing_actions")) {
    if (sub.phase === "trial" || sub.base_phase === "trial" || (sub.base_phase === "free" && sub.trial_ends_at)) {
      actions.push({ key: "extend", label: "Extend trial", title: "Extend the free trial", description: "Adds days to the trial; the owner is told in the app.", confirm: "Extend trial", path: `/organizations/${id}/extend-trial`,
        fields: [{ key: "days", label: "Extra days (1–30)", type: "number", min: 1, max: 30, defaultValue: "7" }], body: (v) => ({ days: Number(v.days), reason: v.reason }) });
    }
    actions.push({ key: "comp", label: "Give free months", title: "Give a plan free until a date", description: "The business gets this plan's features without paying until the date. It never lowers a plan they already pay for.",
      confirm: "Give complimentary plan", path: `/organizations/${id}/comp`, body: (v) => ({ plan: v.plan, until: v.until, reason: v.reason }),
      fields: [{ key: "plan", label: "Plan", type: "select", options: [{ value: "starter", label: "Starter" }, { value: "professional", label: "Professional" }, { value: "business", label: "Business" }], defaultValue: "professional" },
               { key: "until", label: "Free until (IST date, at most 1 year)", type: "date", defaultValue: tomorrowPlus(30) }] });
    if (sub.comp_until) actions.push({ key: "comp_end", label: "End free months", title: "End the complimentary plan", description: "They return to their own plan straight away.", confirm: "End it", path: `/organizations/${id}/comp/end` });
    if (sub.autopay && ["pending", "authorized"].includes(sub.autopay.status)) {
      actions.push({ key: "cancel", label: "Cancel autopay", title: "Cancel autopay", description: "Cancels at Razorpay. A paid plan stays until its period ends; nothing more is charged.", confirm: "Cancel autopay", danger: true, path: `/organizations/${id}/cancel-autopay` });
    }
  }
  if (admin.role === "super_admin" && !d.suspension?.reason.startsWith("Closed and erased")) {
    actions.push({ key: "close", label: "Close & erase…", title: `Close ${d.name} and erase its personal data`, danger: true, path: `/organizations/${id}/close`,
      description: "For a privacy request from the owner. Autopay is cancelled, the team loses access, and customers, contact details, notes, AI chats, notifications and payment details are deleted. Invoices, expenses and bills are kept for the legal retention period. This cannot be undone.",
      confirm: "Close and erase", fields: [{ key: "confirm", label: "Type the business name to confirm", type: "text" }], body: (v) => ({ reason: v.reason, confirm: v.confirm }) });
  }
  const refundOf = (bill: OrgDetail["bills"][number]): Action => ({
    key: `refund-${bill.id}`, label: "Refund", title: `Refund on ${bill.number}`, description: `Up to ${formatINR(bill.total_paise)} minus earlier refunds goes back to the original payment method. A credit note / refund receipt is issued and the business's expense is lowered.`,
    confirm: "Refund", danger: true, path: `/bills/${bill.id}/refund`, fields: [{ key: "amount", label: "Amount in ₹", type: "number", min: 1, defaultValue: String(bill.total_paise / 100) }],
    body: (v) => ({ amount_paise: Math.round(Number(v.amount) * 100), reason: v.reason }),
  });

  return (
    <div data-testid="admin-org-detail">
      <Link to="/admin/businesses" className="mb-4 inline-flex items-center gap-1.5 text-xs text-neutral-600 hover:text-neutral-800"><ArrowLeft className="size-3.5" /> Businesses</Link>
      <AdminHeader title={d.name} sub={`${d.business_type || "Business"} · ${d.city || "city not set"} · joined ${d.created_at ? formatDate(d.created_at) : "—"} · read-only access until ${formatDateTimeIST(d.access_expires_at)}`}
        right={<div className="flex flex-wrap gap-2">{actions.map((a) => <Button key={a.key} size="sm" variant={a.danger ? "destructive" : "outline"} onClick={() => run(a)} data-testid={`admin-action-${a.key}`}>{a.label}</Button>)}</div>} />
      {d.suspension && (
        <div className="mb-6 rounded-xl border border-red-500/30 bg-red-500/[0.06] p-4 text-sm text-red-900" data-testid="admin-org-suspended">
          Suspended {formatDateTimeIST(d.suspension.at)} by {d.suspension.by}. Reason: {d.suspension.reason}{d.suspension.message ? ` · Shown to them: “${d.suspension.message}”` : ""}
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Box title="Plan & billing" testId="admin-org-subscription">
          <p className="flex flex-wrap items-center gap-2 text-sm text-neutral-800"><b>{sub.plan_name}</b> <Pill value={sub.phase} testId="admin-org-phase" />{sub.autopay && <span className="text-xs text-neutral-600">autopay {sub.autopay.status} ({sub.autopay.plan})</span>}</p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            {sub.trial_ends_at && <><dt className="text-neutral-500">Trial ends</dt><dd className="text-neutral-700">{formatDate(sub.trial_ends_at)}</dd></>}
            {sub.access_until && <><dt className="text-neutral-500">Access until</dt><dd className="text-neutral-700">{formatDate(sub.access_until)}</dd></>}
            {sub.comp_until && <><dt className="text-neutral-500">Complimentary until</dt><dd className="text-neutral-700">{formatDate(sub.comp_until)}</dd></>}
          </dl>
          <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto text-xs text-neutral-600">{sub.history.map((h) => <li key={`${h.at}${h.event}`}><span className="tabular-nums text-neutral-500">{formatDate(h.at)}</span> {h.event} {h.detail && `· ${h.detail}`}</li>)}</ul>
        </Box>
        <Box title="Usage" testId="admin-org-usage">
          <div className="grid gap-2">
            {Object.entries(d.usage).map(([k, u]) => <div key={k} className="flex justify-between text-sm"><span className="text-neutral-600">{USAGE_LABEL[k] ?? k}</span><span className="tabular-nums text-neutral-900">{u.used} / {u.limit ?? "∞"}</span></div>)}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-neutral-600">
            {Object.entries(d.counts).map(([k, v]) => <span key={k}>{k.replace("_", " ")}: <b className="text-neutral-800">{v}</b></span>)}
          </div>
        </Box>
        <Box title="Team" testId="admin-org-team">
          <ul className="divide-y divide-neutral-200 text-sm">
            {d.members.map((m) => <li key={m.user_id} className="flex flex-wrap justify-between gap-2 py-2"><span className="text-neutral-800">{m.name}<span className="block tabular-nums text-xs text-neutral-500">{m.email}</span></span><span className="flex items-center gap-2"><Pill value={m.role} />{m.disabled && <Pill value="suspended" label="disabled" />}</span></li>)}
          </ul>
        </Box>
        <Box title="Money in this business" sub="From their own invoices and expenses" testId="admin-org-money">
          <div className="grid grid-cols-2 gap-2 text-sm">
            {Object.entries(d.totals).map(([k, v]) => <div key={k}><p className="text-xs text-neutral-500">{k.replace("_paise", "").replace("_", " ")}</p><p className="tabular-nums text-neutral-900">{formatINR(v)}</p></div>)}
          </div>
          {d.recent_invoices.length > 0 && <Table head={["Invoice", "Status", "Total", "Due"]} minWidth={380}>{d.recent_invoices.map((i) => <tr key={i.number}><td className="px-3 py-1.5 tabular-nums text-xs">{i.number}</td><td className="px-3 py-1.5"><Pill value={i.status} /></td><td className="px-3 py-1.5 tabular-nums text-xs">{formatINR(i.total_paise)}</td><td className="px-3 py-1.5 tabular-nums text-xs">{formatDate(i.due_date)}</td></tr>)}</Table>}
        </Box>
        <Box title="Bills from MAXIMUMOS" testId="admin-org-bills">
          {d.bills.length === 0 ? <p className="text-sm text-neutral-500">No subscription payments yet.</p> : (
            <ul className="divide-y divide-neutral-200 text-sm">
              {d.bills.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="text-neutral-800">{b.title} <span className="tabular-nums text-xs text-neutral-500">{b.number}</span> · {formatDate(b.issue_date)}</span>
                  <span className="flex items-center gap-2"><span className="tabular-nums">{b.kind === "credit_note" ? "−" : ""}{formatINR(b.total_paise)}</span>
                    {b.kind === "invoice" && b.payment_id && can(admin.role, "billing_actions") && <Button size="sm" variant="outline" onClick={() => run(refundOf(b))} data-testid={`admin-refund-${b.number}`}>Refund</Button>}</span>
                </li>
              ))}
            </ul>
          )}
        </Box>
        <Box title="Problems" sub="Emails that failed or were skipped · billing follow-ups" testId="admin-org-problems">
          {d.email_problems.length === 0 && d.billing_tasks.length === 0 ? <p className="text-sm text-neutral-500">Nothing failing.</p> : (
            <ul className="space-y-1.5 text-xs text-neutral-700">
              {d.email_problems.map((e, i) => <li key={`e${i}`}><Pill value={e.status} /> {e.kind} to {e.to} · {formatDateTimeIST(e.created_at)} {e.last_error && <span className="text-neutral-500">· {e.last_error}</span>}</li>)}
              {d.billing_tasks.map((t) => <li key={t.id}><Pill value={t.status} /> {t.kind} · {t.attempts} attempt(s) {t.last_error && <span className="text-neutral-500">· {t.last_error}</span>}</li>)}
            </ul>
          )}
        </Box>
      </div>
      <Box title="Recent activity" sub="The business's own audit log (latest 20)" className="mt-6" testId="admin-org-activity">
        <ul className="space-y-1 text-xs text-neutral-600">{d.activity.map((a, i) => <li key={i}><span className="tabular-nums text-neutral-500">{formatDateTimeIST(a.at)}</span> <b className="text-neutral-700">{a.action}</b> {a.detail}</li>)}</ul>
      </Box>
      {action && (
        <ReasonDialog open title={action.title} description={action.description} confirm={action.confirm} danger={action.danger} fields={action.fields} onClose={() => setAction(null)} testId="admin-action-dialog"
          onSubmit={async (v) => {
            const { message } = await adminPost<{ message: string }>(action.path, action.body ? action.body(v) : { ...v });
            toast.success(message);
            await refresh();
          }} />
      )}
    </div>
  );
}
