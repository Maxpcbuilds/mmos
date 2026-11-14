import { useState } from "react";
import type { ReactNode } from "react";
import { useOutletContext } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/auth";
import type { AdminMe } from "@/lib/admin";
import { cn } from "@/lib/utils";

export const useAdmin = () => useOutletContext<AdminMe>();
export const adminInput = "h-9 w-full rounded-lg border border-neutral-700 bg-sunken px-3 text-sm text-neutral-100 outline-none placeholder:text-neutral-500 focus:border-amber-400/60";

export function AdminHeader({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-heading text-2xl font-semibold text-white" data-testid="admin-page-title">{title}</h1>
        {sub && <p className="mt-1 max-w-3xl text-sm text-neutral-400">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function Box({ title, sub, children, testId, className, right }: { title?: string; sub?: string; children: ReactNode; testId?: string; className?: string; right?: ReactNode }) {
  return (
    <section className={cn("min-w-0 rounded-2xl border border-neutral-800 bg-surface p-5", className)} data-testid={testId}>
      {(title || right) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div>{title && <h2 className="text-sm font-semibold text-neutral-100">{title}</h2>}{sub && <p className="mt-0.5 text-xs text-neutral-500 [overflow-wrap:anywhere]">{sub}</p>}</div>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpi({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId?: string }) {
  return (
    <div className="rounded-2xl border border-neutral-800 bg-surface p-4" data-testid={testId}>
      <p className="text-[11px] uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1.5 font-mono text-xl font-semibold text-white">{value}</p>
      {hint && <p className="mt-1 text-[11px] text-neutral-500">{hint}</p>}
    </div>
  );
}

const TONES: Record<string, string> = {
  ok: "bg-emerald-500/15 text-emerald-200", warning: "bg-amber-500/15 text-amber-200", critical: "bg-red-500/15 text-red-200",
  free: "bg-neutral-500/15 text-neutral-300", trial: "bg-teal-500/20 text-teal-200", trial_converting: "bg-teal-500/20 text-teal-200",
  active: "bg-emerald-500/15 text-emerald-200", past_due: "bg-red-500/15 text-red-200", cancelled: "bg-amber-500/15 text-amber-200",
  complimentary: "bg-mint-500/15 text-mint-200", activating: "bg-mint-500/15 text-mint-200", suspended: "bg-red-500/20 text-red-200",
  open: "bg-amber-500/15 text-amber-200", waiting: "bg-mint-500/15 text-mint-200", closed: "bg-neutral-500/15 text-neutral-300",
  pending: "bg-amber-500/15 text-amber-200", running: "bg-mint-500/15 text-mint-200", done: "bg-emerald-500/15 text-emerald-200", failed: "bg-red-500/15 text-red-200",
  todo: "bg-red-500/15 text-red-200", recommended: "bg-amber-500/15 text-amber-200", manual: "bg-teal-500/20 text-teal-200", info: "bg-neutral-500/15 text-neutral-300",
};

export function Pill({ value, label, testId }: { value: string; label?: string; testId?: string }) {
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium", TONES[value] ?? "bg-neutral-500/15 text-neutral-300")} data-testid={testId}>{label ?? value.replace(/_/g, " ")}</span>;
}

export interface ReasonField { key: string; label: string; type: "number" | "date" | "select" | "text"; options?: { value: string; label: string }[]; min?: number; max?: number; defaultValue?: string }

/** Every admin change needs a written reason (it goes to the audit log). Optional extra fields per action. */
export function ReasonDialog({ open, title, description, confirm, danger, fields = [], onClose, onSubmit, testId }: {
  open: boolean; title: string; description: string; confirm: string; danger?: boolean; fields?: ReasonField[]; testId?: string;
  onClose: () => void; onSubmit: (values: Record<string, string>) => Promise<unknown>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = (f: ReasonField) => values[f.key] ?? f.defaultValue ?? "";
  const reason = values.reason ?? "";
  const close = () => { setValues({}); setError(""); onClose(); };
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await onSubmit({ ...Object.fromEntries(fields.map((f) => [f.key, value(f)])), reason: reason.trim() });
      close();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="border-neutral-800 bg-sunken" data-testid={testId ?? "reason-dialog"}>
        <DialogHeader>
          <DialogTitle className="text-neutral-50">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {fields.map((f) => (
            <label key={f.key} className="text-xs text-neutral-400">{f.label}
              {f.type === "select" ? (
                <select value={value(f)} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} className={cn(adminInput, "mt-1")} data-testid={`reason-field-${f.key}`}>
                  {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <input type={f.type} min={f.min} max={f.max} value={value(f)} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} className={cn(adminInput, "mt-1 [color-scheme:dark]")} data-testid={`reason-field-${f.key}`} />
              )}
            </label>
          ))}
          <label className="text-xs text-neutral-400">Reason (kept in the audit log)
            <textarea value={reason} onChange={(e) => setValues((v) => ({ ...v, reason: e.target.value }))} rows={3} maxLength={300} className="mt-1 w-full rounded-lg border border-neutral-700 bg-sunken px-3 py-2 text-sm text-neutral-100 outline-none focus:border-amber-400/60" placeholder="At least 10 characters, e.g. the ticket number and what was asked" data-testid="reason-input" />
          </label>
          {error && <p className="text-xs text-red-300" role="alert" data-testid="reason-error">{error}</p>}
        </div>
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={close} disabled={busy} data-testid="reason-cancel">Cancel</Button>
          <Button onClick={() => void submit()} disabled={busy || reason.trim().length < 10} className={danger ? "bg-red-500 text-white hover:bg-red-400" : "bg-amber-400 text-canvas hover:bg-amber-300"} data-testid="reason-confirm">
            {busy && <Loader2 className="size-4 animate-spin" />} {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Table({ head, children, testId, minWidth = 640 }: { head: string[]; children: ReactNode; testId?: string; minWidth?: number }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-800" data-testid={testId}>
      <table className="w-full text-sm" style={{ minWidth }}>
        <thead><tr className="border-b border-neutral-800 text-left text-[11px] uppercase tracking-wide text-neutral-500">{head.map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-neutral-800/70">{children}</tbody>
      </table>
    </div>
  );
}

export const pct = (v: number | null | undefined) => (v == null ? "—" : `${v}%`);
export const micros = (v: number) => `₹${(v / 1_000_000).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
