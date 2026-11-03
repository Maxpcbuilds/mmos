import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Search, UserPlus, Phone, Mail, MapPin, Building2, CalendarClock, Info } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, Panel, PhaseTag, SegmentBadge } from "@/components/common";
import { Field, SimpleSelect, indianStates, inputCls } from "@/components/fields";
import { demoApi, useDemo } from "@/lib/demo-data";
import type { Customer, Segment } from "@/lib/demo-data";
import { EMAIL_REGEX, GSTIN_REGEX, PHONE_REGEX, formatDate, formatINR0, initials } from "@/lib/format";
import { cn } from "@/lib/utils";

const segments: { key: Segment | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "retainer", label: "Retainer" },
  { key: "project", label: "Project" },
  { key: "lead", label: "Lead" },
  { key: "inactive", label: "Inactive" },
];

function AddCustomerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const empty = { name: "", contact: "", email: "", phone: "", state: "", gstin: "", segment: "lead" };
  const [f, setF] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.name.trim().length < 2) er.name = "Business or customer name is required";
    if (f.contact.trim().length < 2) er.contact = "Contact person is required";
    if (!EMAIL_REGEX.test(f.email.trim())) er.email = "Enter a valid email";
    if (!PHONE_REGEX.test(f.phone.replace(/\s/g, ""))) er.phone = "Enter a 10-digit Indian mobile number";
    if (!f.state) er.state = "Choose a state";
    if (f.gstin && !GSTIN_REGEX.test(f.gstin)) er.gstin = "GSTIN format looks wrong";
    else if (f.gstin && f.state && f.gstin.slice(0, 2) !== f.state) er.gstin = "GSTIN state code doesn't match the selected state";
    setErrors(er);
    if (Object.keys(er).length) return;
    toast.success("Details look good", { description: "Demo only — saving customers arrives in Phase 3. Nothing was stored." });
    setF(empty);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-slate-800 bg-[#0F172A] sm:max-w-lg" data-testid="add-customer-dialog">
        <DialogHeader>
          <DialogTitle className="text-slate-50">Add customer</DialogTitle>
          <DialogDescription>Fields are validated now; saving arrives in Phase 3.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2" data-testid="add-customer-form">
          <Field label="Customer / business name" htmlFor="c-name" error={errors.name} className="sm:col-span-2">
            <input id="c-name" value={f.name} onChange={(e) => set("name")(e.target.value)} aria-invalid={!!errors.name} className={inputCls} data-testid="customer-name-input" />
          </Field>
          <Field label="Contact person" htmlFor="c-contact" error={errors.contact}>
            <input id="c-contact" value={f.contact} onChange={(e) => set("contact")(e.target.value)} aria-invalid={!!errors.contact} className={inputCls} data-testid="customer-contact-input" />
          </Field>
          <Field label="Mobile" htmlFor="c-phone" error={errors.phone}>
            <input id="c-phone" value={f.phone} onChange={(e) => set("phone")(e.target.value)} aria-invalid={!!errors.phone} className={inputCls} placeholder="98450 12345" data-testid="customer-phone-input" />
          </Field>
          <Field label="Email" htmlFor="c-email" error={errors.email} className="sm:col-span-2">
            <input id="c-email" value={f.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={!!errors.email} className={inputCls} data-testid="customer-email-input" />
          </Field>
          <Field label="State" htmlFor="c-state" error={errors.state}>
            <SimpleSelect id="c-state" value={f.state} onChange={set("state")} options={indianStates} testId="customer-state-select" invalid={!!errors.state} />
          </Field>
          <Field label="Segment" htmlFor="c-segment">
            <SimpleSelect id="c-segment" value={f.segment} onChange={set("segment")} options={segments.slice(1).map((s) => ({ value: s.key, label: s.label }))} testId="customer-segment-select" />
          </Field>
          <Field label="GSTIN (optional)" htmlFor="c-gstin" error={errors.gstin} className="sm:col-span-2">
            <input id="c-gstin" value={f.gstin} maxLength={15} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} aria-invalid={!!errors.gstin} className={cn(inputCls, "font-mono")} placeholder="29AAFCK2345L1Z8" data-testid="customer-gstin-input" />
          </Field>
          <DialogFooter className="sm:col-span-2 border-slate-800 bg-transparent">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="add-customer-cancel">Cancel</Button>
            <Button type="submit" className="bg-sky-500 text-[#0B0F19] hover:bg-sky-400" data-testid="add-customer-submit">Validate (demo)</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CustomerDetail({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  return (
    <Sheet open={!!customer} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto border-slate-800 bg-[#0F172A] sm:max-w-md" data-testid="customer-detail-panel">
        {customer && (
          <>
            <SheetHeader className="border-b border-slate-800 pb-4">
              <div className="flex items-center gap-3">
                <span className="grid size-11 place-items-center rounded-xl bg-gradient-to-br from-sky-500/25 to-violet-500/25 text-sm font-semibold text-white">{initials(customer.name)}</span>
                <div>
                  <SheetTitle className="text-slate-50" data-testid="customer-detail-name">{customer.name}</SheetTitle>
                  <SheetDescription>{customer.contact_person} · since {formatDate(customer.created_at)}</SheetDescription>
                </div>
              </div>
              <div className="mt-2"><SegmentBadge segment={customer.segment} /></div>
            </SheetHeader>
            <div className="flex flex-col gap-5 px-4 pb-6">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-800 p-3">
                  <p className="text-[11px] text-slate-500">Lifetime value</p>
                  <p className="font-mono text-base text-white">{formatINR0(customer.lifetime_value_paise)}</p>
                </div>
                <div className="rounded-xl border border-slate-800 p-3">
                  <p className="text-[11px] text-slate-500">Outstanding</p>
                  <p className={cn("font-mono text-base", customer.outstanding_paise ? "text-amber-300" : "text-white")}>{formatINR0(customer.outstanding_paise)}</p>
                </div>
              </div>
              <div className="flex flex-col gap-2.5 text-sm text-slate-300">
                <p className="flex items-center gap-2"><Mail className="size-4 text-slate-500" />{customer.email}</p>
                <p className="flex items-center gap-2"><Phone className="size-4 text-slate-500" />{customer.phone}</p>
                <p className="flex items-center gap-2"><MapPin className="size-4 text-slate-500" />{customer.city}, {customer.state}</p>
                <p className="flex items-center gap-2"><Building2 className="size-4 text-slate-500" /><span className="font-mono text-xs">{customer.gstin ?? "Unregistered (no GSTIN)"}</span></p>
                <p className="flex items-center gap-2"><CalendarClock className="size-4 text-slate-500" />Next follow-up: {customer.next_follow_up ? formatDate(customer.next_follow_up) : "—"}</p>
              </div>
              <div>
                <p className="eyebrow mb-3">History</p>
                {customer.history.length ? (
                  <ol className="relative ml-2 border-l border-slate-800">
                    {customer.history.map((h) => (
                      <li key={`${h.date}-${h.type}-${h.note}`} className="mb-4 ml-4">
                        <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full border border-slate-700 bg-sky-400/80" />
                        <p className="text-[11px] text-slate-500">{formatDate(h.date)} · <span className="capitalize">{h.type}</span></p>
                        <p className="text-sm text-slate-200">{h.note}</p>
                      </li>
                    ))}
                  </ol>
                ) : <p className="text-sm text-slate-500">No activity recorded yet.</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" data-testid="customer-log-followup" onClick={() => toast("Follow-ups are saved from Phase 3", { description: "Demo only." })}>Log follow-up</Button>
                <PhaseTag phase={3} label="Editing in" />
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

export default function Customers() {
  const customers = useDemo("customers", demoApi.customers);
  const [q, setQ] = useState("");
  const [seg, setSeg] = useState<Segment | "all">("all");
  const [selected, setSelected] = useState<Customer | null>(null);
  const [adding, setAdding] = useState(false);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return customers.filter(
      (c) => (seg === "all" || c.segment === seg) && (!t || [c.name, c.contact_person, c.city, c.email].some((v) => v.toLowerCase().includes(t))),
    );
  }, [customers, q, seg]);

  const counts = useMemo(() => {
    const m: Record<string, number> = { all: customers.length };
    for (const c of customers) m[c.segment] = (m[c.segment] ?? 0) + 1;
    return m;
  }, [customers]);

  return (
    <div>
      <PageHeader
        eyebrow="AI Customer Manager"
        title="Customers & leads"
        description="Every client, lead and follow-up in one place. Sample records for Nimbus Pixel Studio."
        actions={<Button onClick={() => setAdding(true)} data-testid="add-customer-btn" className="gap-2 bg-sky-500 text-[#0B0F19] hover:bg-sky-400"><UserPlus className="size-4" /> Add customer</Button>}
      />
      <Panel className="p-0" testId="customers-panel">
        <div className="flex flex-col gap-3 border-b border-slate-800 p-4 md:flex-row md:items-center md:justify-between">
          <div className="flex gap-1.5 overflow-x-auto" role="tablist">
            {segments.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setSeg(s.key)}
                data-testid={`customer-filter-${s.key}`}
                data-active={seg === s.key}
                className={cn("whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-200", seg === s.key ? "bg-[#1E293B] text-sky-300" : "text-slate-400 hover:text-slate-100")}
              >
                {s.label} <span className="ml-1 text-slate-500">{counts[s.key] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="relative md:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, city, email…" className={cn(inputCls, "pl-9")} data-testid="customer-search-input" />
          </div>
        </div>

        {/* Desktop table */}
        <div className="hidden md:block">
          <Table>
            <TableHeader>
              <TableRow className="border-slate-800 hover:bg-transparent">
                <TableHead className="pl-5 text-slate-500">Customer</TableHead>
                <TableHead className="text-slate-500">Segment</TableHead>
                <TableHead className="text-slate-500">Location</TableHead>
                <TableHead className="text-right text-slate-500">Lifetime value</TableHead>
                <TableHead className="text-right text-slate-500">Outstanding</TableHead>
                <TableHead className="pr-5 text-slate-500">Last activity</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((c) => (
                <TableRow key={c.id} onClick={() => setSelected(c)} data-testid={`customer-row-${c.id}`} className="cursor-pointer border-slate-800/70 transition-colors hover:bg-slate-800/30">
                  <TableCell className="pl-5">
                    <div className="flex items-center gap-3">
                      <span className="grid size-8 place-items-center rounded-lg bg-slate-800 text-[11px] font-semibold text-slate-200">{initials(c.name)}</span>
                      <div>
                        <p className="text-sm text-slate-100">{c.name}</p>
                        <p className="text-xs text-slate-500">{c.contact_person}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell><SegmentBadge segment={c.segment} /></TableCell>
                  <TableCell className="text-sm text-slate-400">{c.city}</TableCell>
                  <TableCell className="text-right font-mono text-sm text-slate-200">{formatINR0(c.lifetime_value_paise)}</TableCell>
                  <TableCell className={cn("text-right font-mono text-sm", c.outstanding_paise ? "text-amber-300" : "text-slate-500")}>{formatINR0(c.outstanding_paise)}</TableCell>
                  <TableCell className="pr-5 text-sm text-slate-400">{formatDate(c.last_activity)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        {/* Mobile cards */}
        <div className="flex flex-col divide-y divide-slate-800 md:hidden">
          {filtered.map((c) => (
            <button key={c.id} type="button" onClick={() => setSelected(c)} data-testid={`customer-card-${c.id}`} className="flex items-center gap-3 p-4 text-left">
              <span className="grid size-9 place-items-center rounded-lg bg-slate-800 text-[11px] font-semibold text-slate-200">{initials(c.name)}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-slate-100">{c.name}</p>
                <p className="text-xs text-slate-500">{c.city} · {formatDate(c.last_activity)}</p>
              </div>
              <div className="flex flex-col items-end gap-1">
                <SegmentBadge segment={c.segment} />
                {c.outstanding_paise > 0 && <span className="font-mono text-[11px] text-amber-300">{formatINR0(c.outstanding_paise)} due</span>}
              </div>
            </button>
          ))}
        </div>
        {filtered.length === 0 && (
          <div className="flex flex-col items-center gap-2 p-10 text-center" data-testid="customers-empty">
            <Info className="size-5 text-slate-500" />
            <p className="text-sm text-slate-400">No customers match “{q}”.</p>
          </div>
        )}
        <p className="border-t border-slate-800 px-5 py-3 text-xs text-slate-500" data-testid="customers-count">Showing {filtered.length} of {customers.length} sample records</p>
      </Panel>
      <CustomerDetail customer={selected} onClose={() => setSelected(null)} />
      <AddCustomerDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
}
