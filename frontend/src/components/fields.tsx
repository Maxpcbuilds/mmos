import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export const inputCls =
  "h-10 w-full rounded-lg border border-[#24314D] bg-[#0F172A] px-3 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-[border-color,box-shadow] duration-200 focus:border-sky-500/70 focus:shadow-[0_0_0_3px_rgba(56,189,248,0.12)] aria-[invalid=true]:border-red-400/70";

export function Field({ label, htmlFor, error, hint, children, className }: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-xs font-medium text-slate-300">{label}</Label>
      {children}
      {error ? (
        <p className="text-xs text-red-300" data-testid={`${htmlFor}-error`}>{error}</p>
      ) : hint ? (
        <div className="text-[11px] text-slate-500">{hint}</div>
      ) : null}
    </div>
  );
}

export function SimpleSelect({ value, onChange, options, placeholder = "Select…", testId, id, className, invalid }: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  testId: string;
  id?: string;
  className?: string;
  invalid?: boolean;
}) {
  const labels = Object.fromEntries(options.map((o) => [o.value, o.label]));
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        id={id}
        data-testid={testId}
        aria-invalid={invalid || undefined}
        className={cn("h-10 w-full border-[#24314D] bg-[#0F172A] text-slate-100 dark:bg-[#0F172A]", className)}
      >
        <SelectValue>{(v) => (v ? labels[v as string] : <span className="text-slate-500">{placeholder}</span>)}</SelectValue>
      </SelectTrigger>
      <SelectContent className="border-slate-800 bg-[#0F172A]">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} data-testid={`${testId}-option-${o.value}`}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export const businessTypes = [
  "Retail shop",
  "Coaching centre",
  "Freelancer",
  "Digital agency",
  "Service company",
  "Other small business",
].map((t) => ({ value: t.toLowerCase().replace(/\s+/g, "-"), label: t }));

export const indianStates = [
  ["29", "Karnataka"], ["27", "Maharashtra"], ["07", "Delhi"], ["33", "Tamil Nadu"], ["36", "Telangana"],
  ["32", "Kerala"], ["24", "Gujarat"], ["08", "Rajasthan"], ["09", "Uttar Pradesh"], ["19", "West Bengal"],
].map(([code, name]) => ({ value: code, label: `${name} (${code})` }));
