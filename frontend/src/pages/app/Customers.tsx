import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Search, UserPlus, Phone, Mail, MapPin, Building2, CalendarClock, Info, Pencil, Trash2, Loader2, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, Panel, SegmentBadge } from "@/components/common";
import { Field, SimpleSelect, indianStates, inputCls, stateName } from "@/components/fields";
import { apiDelete, apiPost, apiPut } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { CUSTOMERS_KEY, SEGMENT_LABELS, useCustomers } from "@/lib/customers";
import { msg, useT } from "@/lib/i18n";
import type { CustomerIn, CustomerOut, NoteType, Segment } from "@/lib/customers";
import { useInvoices } from "@/lib/finance";
import { EMAIL_REGEX, GSTIN_REGEX, PHONE_REGEX, formatDate, formatINR, initials } from "@/lib/format";
import { cn } from "@/lib/utils";

const segments: { key: Segment | "all"; label: string }[] = [
  { key: "all", label: msg("All") },
  { key: "lead", label: SEGMENT_LABELS.lead },
  { key: "retainer", label: SEGMENT_LABELS.retainer },
  { key: "project", label: SEGMENT_LABELS.project },
  { key: "inactive", label: SEGMENT_LABELS.inactive },
];
const noteTypes: { value: NoteType; label: string }[] = [
  { value: "note", label: "Note" },
  { value: "call", label: "Call" },
  { value: "email", label: "Email" },
  { value: "meeting", label: "Meeting" },
];

type FormState = { name: string; contact: string; email: string; phone: string; city: string; state: string; gstin: string; segment: string; source: string; followUp: string };
const emptyForm: FormState = { name: "", contact: "", email: "", phone: "", city: "", state: "", gstin: "", segment: "lead", source: "", followUp: "" };

const toForm = (c: CustomerOut): FormState => ({
  name: c.name, contact: c.contact_person, email: c.email, phone: c.phone, city: c.city, state: c.state_code,
  gstin: c.gstin ?? "", segment: c.segment, source: c.source, followUp: c.next_follow_up ?? "",
});

function validateForm(f: FormState): Record<string, string> {
  const er: Record<string, string> = {};
  if (f.name.trim().length < 2) er.name = "Business or customer name is required";
  if (f.contact.trim().length < 2) er.contact = "Contact person is required";
  if (!EMAIL_REGEX.test(f.email.trim())) er.email = "Enter a valid email";
  if (!PHONE_REGEX.test(f.phone.replace(/\s/g, ""))) er.phone = "Enter a 10-digit Indian mobile number";
  if (!f.state) er.state = "Choose a state";
  if (f.gstin && !GSTIN_REGEX.test(f.gstin)) er.gstin = "GSTIN format looks wrong";
  else if (f.gstin && f.state && f.gstin.slice(0, 2) !== f.state) er.gstin = "GSTIN state code doesn't match the selected state";
  return er;
}

const toBody = (f: FormState, whatsappOk: boolean): CustomerIn => ({
  name: f.name.trim(), contact_person: f.contact.trim(), email: f.email.trim(), phone: f.phone.replace(/\s/g, ""),
  city: f.city.trim(), state_code: f.state, gstin: f.gstin.trim() || null, segment: f.segment as Segment,
  source: f.source.trim(), next_follow_up: f.followUp || null, whatsapp_ok: whatsappOk,
});

function CustomerFormDialog({ open, onOpenChange, editing, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; editing: CustomerOut | null; onSaved: (c: CustomerOut) => void }) {
  const qc = useQueryClient();
  const { t } = useT();
  const segmentOptions = segments.slice(1).map((s) => ({ value: s.key, label: t(s.label) }));
  const [f, setF] = useState<FormState>(emptyForm);
  const [whatsappOk, setWhatsappOk] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (open) {
      setF(editing ? toForm(editing) : emptyForm);
      setWhatsappOk(editing?.whatsapp_ok ?? false);
      setErrors({});
    }
  }, [editing, open]);
  const set = (k: keyof FormState) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  const save = useMutation({
    mutationFn: (body: CustomerIn) => (editing ? apiPut<CustomerOut>(`/customers/${editing.id}`, body) : apiPost<CustomerOut>("/customers", body)),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: CUSTOMERS_KEY });
      toast.success(editing ? "Customer updated" : "Customer added", { description: c.name });
      onSaved(c);
      onOpenChange(false);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const er = validateForm(f);
    setErrors(er);
    if (Object.keys(er).length) return;
    save.mutate(toBody(f, whatsappOk));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-neutral-200 bg-sunken sm:max-w-lg" data-testid="customer-form-dialog">
        <DialogHeader>
          <DialogTitle className="text-neutral-950" data-testid="customer-form-title">{editing ? "Edit customer" : "Add customer"}</DialogTitle>
          <DialogDescription>Saved to your business only — no one else can see it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2" data-testid="customer-form">
          <Field label="Customer / business name" htmlFor="c-name" error={errors.name} className="sm:col-span-2">
            <input id="c-name" value={f.name} onChange={(e) => set("name")(e.target.value)} aria-invalid={!!errors.name} className={inputCls} data-testid="customer-name-input" />
          </Field>
          <Field label="Contact person" htmlFor="c-contact" error={errors.contact}>
            <input id="c-contact" value={f.contact} onChange={(e) => set("contact")(e.target.value)} aria-invalid={!!errors.contact} className={inputCls} data-testid="customer-contact-input" />
          </Field>
          <Field label="Mobile" htmlFor="c-phone" error={errors.phone}>
            <input id="c-phone" value={f.phone} inputMode="tel" onChange={(e) => set("phone")(e.target.value)} aria-invalid={!!errors.phone} className={inputCls} placeholder="98450 12345" data-testid="customer-phone-input" />
          </Field>
          <label htmlFor="c-whatsapp" className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-neutral-200 bg-surface/60 p-3 text-sm text-neutral-800 sm:col-span-2">
            <input id="c-whatsapp" type="checkbox" checked={whatsappOk} onChange={(e) => setWhatsappOk(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand-600" data-testid="customer-whatsapp-ok" />
            <span>
              This customer agreed to get WhatsApp messages from us
              <span className="mt-0.5 block text-xs text-neutral-500">
                Needed for automatic WhatsApp reminders. They can reply STOP at any time.
                {editing?.whatsapp_opted_out_at && !editing.whatsapp_ok && <span className="text-amber-800/90" data-testid="customer-whatsapp-stopped"> They replied STOP on {formatDate(editing.whatsapp_opted_out_at)}: tick this only if they've agreed again.</span>}
              </span>
            </span>
          </label>
          <Field label="Email" htmlFor="c-email" error={errors.email} className="sm:col-span-2">
            <input id="c-email" type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={!!errors.email} className={inputCls} data-testid="customer-email-input" />
          </Field>
          <Field label="City" htmlFor="c-city">
            <input id="c-city" value={f.city} onChange={(e) => set("city")(e.target.value)} className={inputCls} data-testid="customer-city-input" />
          </Field>
          <Field label="State" htmlFor="c-state" error={errors.state}>
            <SimpleSelect id="c-state" value={f.state} onChange={set("state")} options={indianStates} placeholder="Choose state" testId="customer-state-select" invalid={!!errors.state} />
          </Field>
          <Field label="Segment" htmlFor="c-segment">
            <SimpleSelect id="c-segment" value={f.segment} onChange={set("segment")} options={segmentOptions} testId="customer-segment-select" />
          </Field>
          <Field label="Source (optional)" htmlFor="c-source">
            <input id="c-source" value={f.source} onChange={(e) => set("source")(e.target.value)} className={inputCls} placeholder="Referral, Instagram…" data-testid="customer-source-input" />
          </Field>
          <Field label="GSTIN (optional)" htmlFor="c-gstin" error={errors.gstin}>
            <input id="c-gstin" value={f.gstin} maxLength={15} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} aria-invalid={!!errors.gstin} className={cn(inputCls, "tabular-nums")} placeholder="29AAFCK2345L1Z8" data-testid="customer-gstin-input" />
          </Field>
          <Field label="Next follow-up (optional)" htmlFor="c-follow">
            <input id="c-follow" type="date" value={f.followUp} onChange={(e) => set("followUp")(e.target.value)} className={cn(inputCls, "[color-scheme:dark]")} data-testid="customer-followup-input" />
          </Field>
          {save.isError && <p role="alert" className="text-xs text-red-700 sm:col-span-2" data-testid="customer-form-error">{errorMessage(save.error)}</p>}
          <DialogFooter className="border-neutral-200 bg-transparent sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="customer-form-cancel">Cancel</Button>
            <Button type="submit" disabled={save.isPending} className="bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="customer-form-submit">
              {save.isPending ? "Saving…" : editing ? "Save changes" : "Add customer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Billed / received / outstanding for one customer, from the invoices list (the same cached query Finance uses).
// Staff can't see finance, so they get nothing here rather than zeros.
function CustomerMoney({ customerId }: { customerId: string }) {
  const role = useMe().data?.user.role;
  const invoicesQuery = useInvoices();
  const totals = useMemo(() => {
    const t = { count: 0, overdue: 0, billed: 0, received: 0, outstanding: 0 };
    for (const inv of invoicesQuery.data ?? []) {
      if (inv.customer_id !== customerId || inv.status === "draft") continue;
      t.count += 1;
      t.billed += inv.total_paise;
      t.received += inv.paid_paise;
      t.outstanding += Math.max(0, inv.total_paise - inv.paid_paise);
      if (inv.status === "overdue") t.overdue += 1;
    }
    return t;
  }, [invoicesQuery.data, customerId]);

  if (!role || role === "staff") return null;
  if (invoicesQuery.isPending) return <div className="h-[88px] animate-pulse rounded-xl border border-neutral-200 bg-surface" />;
  if (invoicesQuery.isError) return null;
  if (totals.count === 0) {
    return <p className="rounded-xl border border-dashed border-neutral-200 p-3 text-xs text-neutral-500" data-testid="customer-money-empty">No invoices sent to this customer yet.</p>;
  }
  const tiles = [
    { label: "Billed", value: totals.billed, cls: "text-neutral-900", id: "billed" },
    { label: "Received", value: totals.received, cls: "text-brand-700", id: "received" },
    { label: "Outstanding", value: totals.outstanding, cls: totals.outstanding > 0 ? "text-amber-700" : "text-neutral-900", id: "outstanding" },
  ];
  return (
    <div className="rounded-xl border border-neutral-200 bg-surface p-3" data-testid="customer-money">
      <div className="grid grid-cols-3 gap-2">
        {tiles.map((t) => (
          <div key={t.id} className="min-w-0">
            <p className="text-xs text-neutral-500">{t.label}</p>
            <p className={cn("truncate tabular-nums text-sm", t.cls)} data-testid={`customer-money-${t.id}`}>{formatINR(t.value)}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-neutral-500">
        {totals.count} {totals.count === 1 ? "invoice" : "invoices"}{totals.overdue > 0 && <span className="text-red-700"> · {totals.overdue} overdue</span>} · drafts not counted
      </p>
    </div>
  );
}

function CustomerDetail({ customer, onClose, onEdit }: { customer: CustomerOut | null; onClose: () => void; onEdit: (c: CustomerOut) => void }) {
  const qc = useQueryClient();
  const [noteType, setNoteType] = useState<string>("note");
  const [note, setNote] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const location = customer ? [customer.city, stateName(customer.state_code)].filter(Boolean).join(", ") : "";

  const addNote = useMutation({
    mutationFn: (id: string) => apiPost<CustomerOut>(`/customers/${id}/notes`, { type: noteType, note: note.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: CUSTOMERS_KEY });
      setNote("");
      toast.success("Activity logged");
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete<void>(`/customers/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: CUSTOMERS_KEY });
      toast.success("Customer deleted");
      setConfirmDelete(false);
      onClose();
    },
  });

  const close = (o: boolean) => {
    if (!o) {
      setConfirmDelete(false);
      setNote("");
      onClose();
    }
  };

  return (
    <Sheet open={!!customer} onOpenChange={close}>
      <SheetContent className="w-full overflow-y-auto border-neutral-200 bg-sunken sm:max-w-md" data-testid="customer-detail-panel">
        {customer && (
          <>
            <SheetHeader className="border-b border-neutral-200 pb-4">
              <div className="flex items-center gap-3">
                <span className="grid size-11 place-items-center rounded-xl bg-gradient-to-br from-brand-500/25 to-teal-500/25 text-sm font-semibold text-neutral-900">{initials(customer.name)}</span>
                <div className="min-w-0">
                  <SheetTitle className="truncate text-neutral-950" data-testid="customer-detail-name">{customer.name}</SheetTitle>
                  <SheetDescription>{customer.contact_person} · added {formatDate(customer.created_at.slice(0, 10))}</SheetDescription>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <SegmentBadge segment={customer.segment} />
                {customer.source && <span className="text-xs text-neutral-500">via {customer.source}</span>}
              </div>
            </SheetHeader>
            <div className="flex flex-col gap-5 px-4 pb-6">
              <div className="flex flex-col gap-2.5 text-sm text-neutral-700">
                <p className="flex items-center gap-2" data-testid="customer-detail-email"><Mail className="size-4 text-neutral-500" />{customer.email}</p>
                <p className="flex items-center gap-2" data-testid="customer-detail-phone"><Phone className="size-4 text-neutral-500" />+91 {customer.phone.slice(0, 5)} {customer.phone.slice(5)}</p>
                <p className="flex items-center gap-2" data-testid="customer-detail-whatsapp">
                  <MessageCircle className="size-4 text-neutral-500" />
                  {customer.whatsapp_ok ? <span>WhatsApp reminders: <span className="text-brand-700">agreed</span></span>
                    : customer.whatsapp_opted_out_at ? <span>WhatsApp reminders: <span className="text-amber-800/90">replied STOP on {formatDate(customer.whatsapp_opted_out_at)}</span></span>
                    : <span className="text-neutral-600">WhatsApp reminders: not agreed yet</span>}
                </p>
                <p className="flex items-center gap-2" data-testid="customer-detail-location"><MapPin className="size-4 text-neutral-500" />{location}</p>
                <p className="flex items-center gap-2"><Building2 className="size-4 text-neutral-500" /><span className="tabular-nums text-xs">{customer.gstin ?? "Unregistered (no GSTIN)"}</span></p>
                <p className="flex items-center gap-2" data-testid="customer-detail-followup"><CalendarClock className="size-4 text-neutral-500" />Next follow-up: {customer.next_follow_up ? formatDate(customer.next_follow_up) : "—"}</p>
              </div>
              <CustomerMoney customerId={customer.id} />

              <div>
                <p className="eyebrow mb-3">Log activity</p>
                <div className="flex flex-col gap-2">
                  <div className="flex gap-2">
                    <SimpleSelect value={noteType} onChange={setNoteType} options={noteTypes} testId="customer-note-type" className="w-32" />
                    <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="What happened?" className={cn(inputCls, "flex-1")} data-testid="customer-note-input" />
                  </div>
                  <Button size="sm" variant="outline" className="self-start" disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate(customer.id)} data-testid="customer-note-submit">
                    {addNote.isPending ? <Loader2 className="size-3.5 animate-spin" /> : "Save activity"}
                  </Button>
                  {addNote.isError && <p className="text-xs text-red-700">{errorMessage(addNote.error)}</p>}
                </div>
              </div>

              <div>
                <p className="eyebrow mb-3">History</p>
                {customer.notes.length ? (
                  <ol className="relative ml-2 border-l border-neutral-200" data-testid="customer-history">
                    {customer.notes.map((h) => (
                      <li key={h.id} className="mb-4 ml-4" data-testid={`customer-note-${h.id}`}>
                        <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full border border-neutral-300 bg-brand-600/80" />
                        <p className="text-xs text-neutral-500">{formatDate(h.date)} · <span className="capitalize">{h.type}</span></p>
                        <p className="text-sm text-neutral-800">{h.note}</p>
                      </li>
                    ))}
                  </ol>
                ) : <p className="text-sm text-neutral-500" data-testid="customer-history-empty">No activity recorded yet.</p>}
              </div>

              <div className="flex flex-wrap gap-2 border-t border-neutral-200 pt-4">
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => onEdit(customer)} data-testid="customer-edit-button"><Pencil className="size-3.5" /> Edit</Button>
                {confirmDelete ? (
                  <>
                    <Button size="sm" className="gap-1.5 bg-red-500 text-on-fill hover:bg-red-600" disabled={remove.isPending} onClick={() => remove.mutate(customer.id)} data-testid="customer-delete-confirm">
                      {remove.isPending ? "Deleting…" : "Yes, delete"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)} data-testid="customer-delete-cancel">Keep</Button>
                  </>
                ) : (
                  <Button variant="outline" size="sm" className="gap-1.5 border-red-500/30 text-red-700 hover:text-red-800" onClick={() => setConfirmDelete(true)} data-testid="customer-delete-button"><Trash2 className="size-3.5" /> Delete</Button>
                )}
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

export default function Customers() {
  const { data, isPending, isError, error, refetch } = useCustomers();
  const customers = useMemo(() => data ?? [], [data]);
  const [seg, setSeg] = useState<Segment | "all">("all");
  const { t } = useT();
  // `?customer=<id>` (from Analytics / Overview "needs attention") opens that customer directly;
  // `?q=<text>` comes from the search box in the top bar.
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get("q");
  const [q, setQ] = useState(() => urlQuery ?? "");
  useEffect(() => { if (urlQuery !== null) setQ(urlQuery); }, [urlQuery]);
  const [selectedId, setSelectedIdState] = useState<string | null>(() => searchParams.get("customer"));
  const setSelectedId = (id: string | null) => {
    setSelectedIdState(id);
    if (!id && searchParams.has("customer")) setSearchParams({}, { replace: true });
  };
  // `?new=customer` (the "Add customer" button on Home) opens the form straight away, once.
  const [formOpen, setFormOpen] = useState(() => searchParams.get("new") === "customer");
  useEffect(() => {
    if (!searchParams.has("new")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("new");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);
  const [editing, setEditing] = useState<CustomerOut | null>(null);
  const selected = customers.find((c) => c.id === selectedId) ?? null;

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return customers.filter(
      (c) => (seg === "all" || c.segment === seg) && (!term || [c.name, c.contact_person, c.city, c.email, c.phone].some((v) => v.toLowerCase().includes(term))),
    );
  }, [customers, q, seg]);

  const counts = useMemo(() => {
    const m: Record<string, number> = { all: customers.length };
    for (const c of customers) m[c.segment] = (m[c.segment] ?? 0) + 1;
    return m;
  }, [customers]);

  const openAdd = () => { setEditing(null); setFormOpen(true); };
  const openEdit = (c: CustomerOut) => { setEditing(c); setFormOpen(true); };

  return (
    <div>
      <PageHeader eyebrow="Customers"
        title="Customers & leads"
        description="Every client, lead and follow-up in one place — saved securely for your business only."
        actions={<Button onClick={openAdd} data-testid="add-customer-btn" className="gap-2 bg-brand-600 text-on-fill hover:bg-brand-700"><UserPlus className="size-4" /> Add customer</Button>}
      />
      <Panel className="p-0" testId="customers-panel">
        <div className="flex flex-col gap-3 border-b border-neutral-200 p-4 md:flex-row md:items-center md:justify-between">
          <div className="flex gap-1.5 overflow-x-auto" role="tablist">
            {segments.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setSeg(s.key)}
                data-testid={`customer-filter-${s.key}`}
                data-active={seg === s.key}
                className={cn("whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-200", seg === s.key ? "bg-neutral-200 text-brand-700" : "text-neutral-600 hover:text-neutral-900")}
              >
                {t(s.label)} <span className="ml-1 text-neutral-500">{counts[s.key] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="relative md:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, city, email, phone…" className={cn(inputCls, "pl-9")} data-testid="customer-search-input" />
          </div>
        </div>

        {isPending ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-neutral-500" data-testid="customers-loading"><Loader2 className="size-4 animate-spin" /> Loading customers…</div>
        ) : isError ? (
          <div className="flex flex-col items-center gap-3 p-10 text-center" data-testid="customers-error">
            <p className="text-sm text-red-700">{errorMessage(error, "Couldn't load customers.")}</p>
            <Button size="sm" variant="outline" onClick={() => refetch()} data-testid="customers-retry">Try again</Button>
          </div>
        ) : customers.length === 0 ? (
          <div className="flex flex-col items-center gap-3 p-12 text-center" data-testid="customers-empty-state">
            <span className="grid size-12 place-items-center rounded-2xl bg-brand-500/10 text-brand-700"><UserPlus className="size-5" /></span>
            <p className="text-base font-medium text-neutral-900">Add your first customer</p>
            <p className="max-w-sm text-sm text-neutral-600">Keep contact details, GSTIN and follow-up dates together. Only people in your business can see them.</p>
            <Button onClick={openAdd} className="mt-1 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="customers-empty-add">Add customer</Button>
          </div>
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow className="border-neutral-200 hover:bg-transparent">
                    <TableHead className="pl-5 text-neutral-500">Customer</TableHead>
                    <TableHead className="text-neutral-500">Segment</TableHead>
                    <TableHead className="text-neutral-500">Location</TableHead>
                    <TableHead className="text-neutral-500">Mobile</TableHead>
                    <TableHead className="text-neutral-500">Next follow-up</TableHead>
                    <TableHead className="pr-5 text-neutral-500">Added</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((c) => (
                    <TableRow key={c.id} onClick={() => setSelectedId(c.id)} data-testid={`customer-row-${c.id}`} className="cursor-pointer border-neutral-200/70 transition-colors hover:bg-neutral-200/30">
                      <TableCell className="pl-5">
                        <div className="flex items-center gap-3">
                          <span className="grid size-8 place-items-center rounded-lg bg-neutral-200 text-xs font-semibold text-neutral-800">{initials(c.name)}</span>
                          <div>
                            <p className="text-sm text-neutral-900">{c.name}</p>
                            <p className="text-xs text-neutral-500">{c.contact_person}</p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell><SegmentBadge segment={c.segment} /></TableCell>
                      <TableCell className="text-sm text-neutral-600">{c.city || stateName(c.state_code)}</TableCell>
                      <TableCell className="tabular-nums text-sm text-neutral-700">{c.phone}</TableCell>
                      <TableCell className="text-sm text-neutral-600">{c.next_follow_up ? formatDate(c.next_follow_up) : "—"}</TableCell>
                      <TableCell className="pr-5 text-sm text-neutral-600">{formatDate(c.created_at.slice(0, 10))}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-col divide-y divide-neutral-200 md:hidden">
              {filtered.map((c) => (
                <button key={c.id} type="button" onClick={() => setSelectedId(c.id)} data-testid={`customer-card-${c.id}`} className="flex items-center gap-3 p-4 text-left">
                  <span className="grid size-9 place-items-center rounded-lg bg-neutral-200 text-xs font-semibold text-neutral-800">{initials(c.name)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-neutral-900">{c.name}</p>
                    <p className="text-xs text-neutral-500">{c.city || stateName(c.state_code)} · {c.phone}</p>
                  </div>
                  <SegmentBadge segment={c.segment} />
                </button>
              ))}
            </div>
            {filtered.length === 0 && (
              <div className="flex flex-col items-center gap-2 p-10 text-center" data-testid="customers-empty">
                <Info className="size-5 text-neutral-500" />
                <p className="text-sm text-neutral-600">No customers match your filters.</p>
              </div>
            )}
            <p className="border-t border-neutral-200 px-5 py-3 text-xs text-neutral-500" data-testid="customers-count">Showing {filtered.length} of {customers.length} customers</p>
          </>
        )}
      </Panel>
      <CustomerDetail customer={selected} onClose={() => setSelectedId(null)} onEdit={openEdit} />
      <CustomerFormDialog open={formOpen} onOpenChange={setFormOpen} editing={editing} onSaved={() => setSelectedId(null)} />
    </div>
  );
}
