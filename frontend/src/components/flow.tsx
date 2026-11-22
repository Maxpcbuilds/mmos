// Building blocks for step-by-step flows (redesign, Nov 2026): a progress line, tap-to-choose pills and a
// summary card that sits beside the form and updates as people choose. Used by sign-up, new invoice and plans.
import { useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

/** "Step 2 of 3 · Your login" with a thin progress line. */
export function StepProgress({ step, total, label, className }: { step: number; total: number; label: string; className?: string }) {
  const { t } = useT();
  const stepText = t("Step {step} of {total}", { step, total });
  return (
    <div className={cn("flex min-w-0 items-center gap-3", className)} data-testid="step-progress" aria-label={`${stepText}: ${label}`}>
      <div className="flex w-28 shrink-0 gap-1.5" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={cn("h-1 flex-1 rounded-full transition-colors duration-300", i < step ? "bg-brand-600" : "bg-neutral-200")} />
        ))}
      </div>
      <p className="truncate text-xs text-neutral-600"><span className="text-neutral-800">{stepText}</span> · {label}</p>
    </div>
  );
}

export type Choice<T extends string> = { value: T; label: ReactNode; hint?: ReactNode; disabled?: boolean };

/** One choice from a few, as pills (a radio group). The chosen pill is filled with the brand colour. */
export function ChoicePills<T extends string>({ value, onChange, options, testId, label, invalid, size = "md", className }: {
  value: T | ""; onChange: (value: T) => void; options: Choice<T>[]; testId: string; label: string; invalid?: boolean;
  size?: "sm" | "md"; className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  const current = options.findIndex((o) => o.value === value);
  // Arrow keys move between pills, like any radio group.
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step || !enabled.length) return;
    event.preventDefault();
    const at = enabled.indexOf(index);
    const next = enabled[(at + step + enabled.length) % enabled.length];
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} aria-invalid={invalid || undefined} data-testid={testId} className={cn("flex flex-wrap gap-2", className)}>
      {options.map((o, i) => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={o.disabled}
            tabIndex={selected || (current === -1 && i === enabled[0]) ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(event) => onKeyDown(event, i)}
            data-testid={`${testId}-option-${o.value}`}
            className={cn(
              "inline-flex flex-col items-start justify-center rounded-xl border text-left transition-[background-color,border-color,color] duration-150 outline-none focus-visible:ring-3 focus-visible:ring-brand-600/40 disabled:cursor-not-allowed disabled:opacity-40",
              size === "sm" ? "min-h-10 px-3.5 py-1.5 text-sm" : "min-h-12 px-4 py-2 text-base",
              selected
                ? "border-brand-600 bg-brand-600 font-semibold text-white"
                : cn("bg-surface text-neutral-800 hover:border-brand-400 hover:bg-brand-50", invalid ? "border-red-600/70" : "border-neutral-300"),
            )}
          >
            <span>{o.label}</span>
            {o.hint && <span className={cn("text-xs font-normal", selected ? "text-brand-50" : "text-neutral-500")}>{o.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A labelled question above a control (pills, inputs), numbered when the form is a sequence. */
export function Question({ n, title, hint, error, children, testId }: { n?: number; title: string; hint?: ReactNode; error?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="flex flex-col gap-2.5" data-testid={testId}>
      <div>
        <h3 className="flex items-center gap-2 font-sans text-base font-semibold text-neutral-900">
          {n != null && <span className="grid size-6 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{n}</span>}
          {title}
        </h3>
        {hint && <p className="mt-0.5 text-sm text-neutral-500">{hint}</p>}
      </div>
      {children}
      {error && <p className="text-xs text-red-700" role="alert">{error}</p>}
    </section>
  );
}

/** The card beside a form: what you're getting, line by line, and the total. */
export function SummaryCard({ eyebrow, title, accent, children, className, testId }: {
  eyebrow?: ReactNode; title: ReactNode; accent?: ReactNode; children: ReactNode; className?: string; testId?: string;
}) {
  return (
    <aside className={cn("rounded-2xl border border-neutral-200 bg-paper p-6 text-ink shadow-[0_8px_24px_-12px_rgba(16,32,31,0.14)] sm:p-7", className)} data-testid={testId}>
      {eyebrow && <div className="mb-4">{eyebrow}</div>}
      <h2 className="font-heading text-2xl font-semibold leading-tight tracking-tight text-ink">
        {title} {accent && <span className="text-brand-700">{accent}</span>}
      </h2>
      {children}
    </aside>
  );
}

export function SummaryList({ items, testId }: { items: ReactNode[]; testId?: string }) {
  return (
    <ul className="mt-4 flex flex-col gap-2 text-sm text-neutral-700" data-testid={testId}>
      {items.map((item, i) => (
        <li key={i} className="flex gap-2.5"><span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-brand-600 text-white"><Check className="size-3" strokeWidth={3} /></span><span>{item}</span></li>
      ))}
    </ul>
  );
}

export function SummaryChips({ label, chips }: { label: string; chips: ReactNode[] }) {
  return (
    <div className="mt-5 border-t border-neutral-200 pt-4">
      <p className="text-xs font-medium text-neutral-600">{label}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {chips.map((chip, i) => <span key={i} className="rounded-lg bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-800">{chip}</span>)}
      </div>
    </div>
  );
}

export function SummaryRows({ rows, testId }: { rows: { label: ReactNode; value: ReactNode; muted?: boolean; testId?: string }[]; testId?: string }) {
  return (
    <dl className="mt-5 flex flex-col gap-2 border-t border-neutral-200 pt-4 text-sm" data-testid={testId}>
      {rows.map((row, i) => (
        <div key={i} className="flex items-baseline justify-between gap-4">
          <dt className="text-neutral-600">{row.label}</dt>
          <dd className={cn("text-right tabular-nums", row.muted ? "text-neutral-600" : "text-ink")} data-testid={row.testId}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SummaryTotal({ label, value, note, testId }: { label: ReactNode; value: ReactNode; note?: ReactNode; testId?: string }) {
  return (
    <div className="mt-4 border-t border-neutral-200 pt-4">
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-semibold text-ink">{label}</p>
        <p className="font-heading text-2xl font-bold text-ink" data-testid={testId}>{value}</p>
      </div>
      {note && <p className="mt-1.5 text-xs leading-relaxed text-neutral-600">{note}</p>}
    </div>
  );
}
