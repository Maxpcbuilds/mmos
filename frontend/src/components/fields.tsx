import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { msg, useT } from "@/lib/i18n";

export const inputCls =
  "h-12 w-full rounded-xl border border-neutral-400 bg-surface px-4 text-base text-neutral-900 placeholder:text-neutral-500 outline-none transition-[border-color,box-shadow] duration-200 hover:border-neutral-500 focus:border-brand-600 focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-brand-600)_20%,transparent)] dark:bg-sunken aria-[invalid=true]:border-red-600";

export function Field({ label, htmlFor, error, hint, children, className, aside, large }: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
  /** A link on the label's line, at the right ("Forgot password?"). */
  aside?: ReactNode;
  /** The sign-in pages' bigger, bolder label. */
  large?: boolean;
}) {
  const labelEl = <Label htmlFor={htmlFor} className={large ? "text-[15px] font-semibold text-neutral-900" : "text-sm font-medium text-neutral-800"}>{label}</Label>;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {aside ? <div className="flex items-baseline justify-between gap-3">{labelEl}{aside}</div> : labelEl}
      {children}
      {error ? (
        <p className="text-sm text-red-700" data-testid={`${htmlFor}-error`}>{error}</p>
      ) : hint ? (
        <div className="text-sm text-neutral-500">{hint}</div>
      ) : null}
    </div>
  );
}

export function SimpleSelect({ value, onChange, options, placeholder, testId, id, className, invalid }: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  testId: string;
  id?: string;
  className?: string;
  invalid?: boolean;
}) {
  const { t } = useT();
  const labels = Object.fromEntries(options.map((o) => [o.value, o.label]));
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        id={id}
        data-testid={testId}
        aria-invalid={invalid || undefined}
        className={cn("h-11 w-full min-w-0 rounded-xl border-neutral-200 bg-sunken px-3.5 text-neutral-900 hover:border-neutral-300 dark:border-neutral-400 dark:bg-sunken", className)}
      >
        <SelectValue className="min-w-0">{(v) => <span className={cn("block truncate", !v && "text-neutral-500")}>{v ? labels[v as string] : placeholder ?? t("Select…")}</span>}</SelectValue>
      </SelectTrigger>
      <SelectContent className="border-neutral-200 bg-surface">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} data-testid={`${testId}-option-${o.value}`}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// English labels (translate where shown with t(label)); the saved value is always the English slug.
export const businessTypes = [
  msg("Retail shop"),
  msg("Coaching centre"),
  msg("Freelancer"),
  msg("Digital agency"),
  msg("Service company"),
  msg("Other small business"),
].map((label) => ({ value: label.toLowerCase().replace(/\s+/g, "-"), label }));

export const indianStates = [
  ["35", "Andaman & Nicobar Islands"], ["37", "Andhra Pradesh"], ["12", "Arunachal Pradesh"], ["18", "Assam"], ["10", "Bihar"],
  ["04", "Chandigarh"], ["22", "Chhattisgarh"], ["26", "Dadra & Nagar Haveli and Daman & Diu"], ["07", "Delhi"], ["30", "Goa"],
  ["24", "Gujarat"], ["06", "Haryana"], ["02", "Himachal Pradesh"], ["01", "Jammu & Kashmir"], ["20", "Jharkhand"],
  ["29", "Karnataka"], ["32", "Kerala"], ["38", "Ladakh"], ["31", "Lakshadweep"], ["23", "Madhya Pradesh"],
  ["27", "Maharashtra"], ["14", "Manipur"], ["17", "Meghalaya"], ["15", "Mizoram"], ["13", "Nagaland"],
  ["21", "Odisha"], ["34", "Puducherry"], ["03", "Punjab"], ["08", "Rajasthan"], ["11", "Sikkim"],
  ["33", "Tamil Nadu"], ["36", "Telangana"], ["16", "Tripura"], ["09", "Uttar Pradesh"], ["05", "Uttarakhand"],
  ["19", "West Bengal"],
].map(([code, name]) => ({ value: code, label: `${name} (${code})` }));

const stateNames: Record<string, string> = Object.fromEntries(indianStates.map((o) => [o.value, o.label.replace(/ \(\d+\)$/, "")]));
export const stateName = (code: string) => stateNames[code] ?? "";
