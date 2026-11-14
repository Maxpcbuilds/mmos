import { useState } from "react";
import type { FormEventHandler } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Eye, EyeOff, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, businessTypes, inputCls } from "@/components/fields";
import { ChoicePills, Question, SummaryCard, SummaryChips, SummaryList, SummaryRows, SummaryTotal } from "@/components/flow";
import type { Catalog, PlanOut } from "@/lib/billing";
import { formatINR, passwordStrength } from "@/lib/format";
import { cn } from "@/lib/utils";

export type AuthFormState = {
  business: string;
  owner: string;
  email: string;
  type: string;
  gstin: string;
  password: string;
  confirm: string;
  terms: boolean;
  /** "free", or the trial plan's key: the only plans that change anything at sign-up. */
  plan: string;
};

export const EMPTY_AUTH_FORM: AuthFormState = {
  business: "",
  owner: "",
  email: "",
  type: "",
  gstin: "",
  password: "",
  confirm: "",
  terms: false,
  plan: "free",
};

type SetField = (key: keyof AuthFormState) => (value: string | boolean) => void;

export function FormError({ message, testId }: { message: string; testId: string }) {
  return (
    <div role="alert" className="flex gap-2.5 rounded-xl border border-red-500/40 bg-red-500/[0.08] p-3 text-xs text-red-200" data-testid={testId}>
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <p>{message}</p>
    </div>
  );
}

function PasswordInput({ id, value, onChange, invalid, testId, placeholder, autoComplete }: { id: string; value: string; onChange: (v: string) => void; invalid?: boolean; testId: string; placeholder?: string; autoComplete: "current-password" | "new-password" }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} data-testid={testId} className={cn(inputCls, "pr-10")} placeholder={placeholder} autoComplete={autoComplete} />
      <button type="button" onClick={() => setShow((visible) => !visible)} data-testid={`${testId}-toggle`} aria-label="Toggle password visibility" className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded text-neutral-500 hover:text-neutral-200">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

function SubmitButton({ pending, pendingLabel, label, testId, className }: { pending: boolean; pendingLabel: string; label: string; testId: string; className?: string }) {
  return (
    <Button type="submit" disabled={pending} data-testid={testId} className={cn("h-11 gap-2 bg-mint-400 text-canvas hover:bg-mint-300", className)}>
      {pending ? pendingLabel : label} <ArrowRight className="size-4" />
    </Button>
  );
}

type FormProps = {
  form: AuthFormState;
  errors: Record<string, string>;
  set: SetField;
  onSubmit: FormEventHandler<HTMLFormElement>;
  pending: boolean;
  serverError: string | null;
};

export function LoginForm({ form, errors, set, onSubmit, pending, serverError }: FormProps) {
  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4" data-testid="login-form">
      <Field label="Email" htmlFor="email" error={errors.email}>
        <input id="email" type="email" value={form.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={!!errors.email} data-testid="login-email-input" className={inputCls} placeholder="you@business.in" autoComplete="username" />
      </Field>
      <Field label="Password" htmlFor="password" error={errors.password}>
        <PasswordInput id="password" value={form.password} onChange={(value) => set("password")(value)} invalid={!!errors.password} testId="login-password-input" placeholder="Your password" autoComplete="current-password" />
      </Field>
      <div className="flex justify-end">
        <Link to="/forgot-password" data-testid="login-forgot-password" className="text-xs text-neutral-400 hover:text-mint-300">Forgot password?</Link>
      </div>
      {serverError && <FormError message={serverError} testId="login-server-error" />}
      <SubmitButton pending={pending} pendingLabel="Logging in…" label="Log in" testId="login-submit-button" />
    </form>
  );
}

function StrengthMeter({ password }: { password: string }) {
  if (!password) return null;
  const strength = passwordStrength(password);
  const labels = ["Too weak", "Weak", "Fair", "Good", "Strong"];
  const colors = ["bg-red-400", "bg-red-400", "bg-amber-400", "bg-mint-400", "bg-emerald-400"];
  return (
    <div className="flex items-center gap-2" data-testid="password-strength">
      <div className="flex flex-1 gap-1">
        {[0, 1, 2, 3].map((index) => <span key={index} className={cn("h-1 flex-1 rounded-full transition-colors duration-200", index < strength ? colors[strength] : "bg-neutral-800")} />)}
      </div>
      <span data-testid="password-strength-label">{labels[strength]}</span>
    </div>
  );
}

/** Sign-up in two short steps: the business (name, type, plan, GSTIN), then the login. */
export function RegisterForm({ form, errors, set, onSubmit, pending, serverError, step, onBack, catalog, interestPlan }: FormProps & {
  step: 1 | 2; onBack: () => void; catalog: Catalog | undefined; interestPlan: PlanOut | undefined;
}) {
  const trial = catalog?.plans.find((p) => p.key === catalog.trial_plan);
  const planOptions = [
    { value: "free", label: "Free", hint: "₹0 · free forever" },
    ...(trial ? [{ value: trial.key, label: `${trial.name} trial`, hint: `${trial.trial_days} days free · no card` }] : []),
  ];
  return (
    <form onSubmit={onSubmit} noValidate className="mt-8 flex flex-col gap-7" data-testid="register-form">
      {step === 1 ? (
        <>
          <Field label="Business name" htmlFor="business" error={errors.business}>
            <input id="business" value={form.business} onChange={(e) => set("business")(e.target.value)} aria-invalid={!!errors.business} data-testid="register-business-input" className={inputCls} placeholder="e.g. Sharma Coaching" autoComplete="organization" />
          </Field>
          <Question title="What kind of business is it?" error={errors.type}>
            <ChoicePills value={form.type} onChange={(value) => set("type")(value)} options={businessTypes} testId="register-type-select" label="Business type" invalid={!!errors.type} />
          </Question>
          <Question title="How do you want to start?" hint="You can change plan any time from Settings → Plan & billing.">
            <ChoicePills value={form.plan} onChange={(value) => set("plan")(value)} options={planOptions} testId="register-plan" label="Plan" />
            {interestPlan && interestPlan.key !== "free" && interestPlan.key !== trial?.key && (
              <p className="text-xs text-neutral-400" data-testid="registration-free-plan-note">You picked {interestPlan.name} on the pricing page: start here, then upgrade from Settings → Plan & billing.</p>
            )}
          </Question>
          <Field label="GSTIN (optional)" htmlFor="gstin" error={errors.gstin} hint="Add it to put GST on your invoices. You can add it later in Settings.">
            <input id="gstin" value={form.gstin} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} maxLength={15} aria-invalid={!!errors.gstin} data-testid="register-gstin-input" className={cn(inputCls, "font-mono tracking-wider")} placeholder="29ABCPN1234F1Z5" />
          </Field>
          <SubmitButton pending={false} pendingLabel="" label="Continue" testId="register-next-button" className="h-12 w-full text-[0.95rem]" />
        </>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Your name" htmlFor="owner" error={errors.owner}>
              <input id="owner" value={form.owner} onChange={(e) => set("owner")(e.target.value)} aria-invalid={!!errors.owner} data-testid="register-owner-input" className={inputCls} placeholder="Full name" autoComplete="name" />
            </Field>
            <Field label="Email" htmlFor="email" error={errors.email}>
              <input id="email" type="email" value={form.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={!!errors.email} data-testid="register-email-input" className={inputCls} placeholder="you@business.in" autoComplete="email" />
            </Field>
          </div>
          <Field label="Password" htmlFor="password" error={errors.password} hint={<StrengthMeter password={form.password} />}>
            <PasswordInput id="password" value={form.password} onChange={(value) => set("password")(value)} invalid={!!errors.password} testId="register-password-input" placeholder="Min. 8 characters" autoComplete="new-password" />
          </Field>
          <Field label="Confirm password" htmlFor="confirm" error={errors.confirm}>
            <PasswordInput id="confirm" value={form.confirm} onChange={(value) => set("confirm")(value)} invalid={!!errors.confirm} testId="register-confirm-input" autoComplete="new-password" />
          </Field>
          <div>
            <label className="flex items-start gap-2.5 text-xs text-neutral-400">
              <Checkbox checked={form.terms} onCheckedChange={(value) => set("terms")(value === true)} data-testid="register-terms-checkbox" className="mt-0.5" />
              <span>
                I agree to the <a href="/terms" target="_blank" rel="noopener" className="text-mint-300 underline-offset-2 hover:underline" data-testid="register-terms-link">Terms of Service</a> and
                {" "}<a href="/privacy" target="_blank" rel="noopener" className="text-mint-300 underline-offset-2 hover:underline" data-testid="register-privacy-link">Privacy Policy</a>, and I am 18 or older.
              </span>
            </label>
            {errors.terms && <p className="mt-1 text-xs text-red-300" data-testid="terms-error">{errors.terms}</p>}
          </div>
          {serverError && <FormError message={serverError} testId="register-server-error" />}
          <div className="flex flex-col-reverse gap-3 sm:flex-row">
            <Button type="button" variant="outline" onClick={onBack} className="h-12 gap-1.5 sm:w-32" data-testid="register-back-button"><ArrowLeft className="size-4" /> Back</Button>
            <SubmitButton pending={pending} pendingLabel="Creating account…" label="Create account" testId="register-submit-button" className="h-12 flex-1 text-[0.95rem]" />
          </div>
        </>
      )}
    </form>
  );
}

const typeLabel = (value: string) => businessTypes.find((t) => t.value === value)?.label;

/** The light card beside sign-up: the plan they're starting on, what it includes, and what it costs today (₹0). */
export function SignupSummary({ form, catalog }: { form: AuthFormState; catalog: Catalog | undefined }) {
  const plan = catalog?.plans.find((p) => p.key === form.plan) ?? catalog?.plans.find((p) => p.key === "free");
  if (!plan) return <SummaryCard title="Your" accent="MAXIMUMOS" testId="signup-summary"><p className="mt-3 text-sm text-neutral-600">Loading plans…</p></SummaryCard>;
  const trial = plan.trial_days > 0;
  const limit = (value: number | null, unit = "") => (value == null ? "Unlimited" : `${value.toLocaleString("en-IN")}${unit}`);
  return (
    <SummaryCard
      testId="signup-summary"
      eyebrow={<span className="inline-flex rounded-full bg-mint-600/10 px-2.5 py-1 text-[11px] font-semibold text-mint-800">{trial ? `${plan.trial_days}-day free trial` : "Free forever"}</span>}
      title="MAXIMUMOS"
      accent={trial ? `${plan.name} trial` : plan.name}
    >
      <p className="mt-1 text-sm text-neutral-600">{plan.tagline}</p>
      <SummaryList items={plan.included.slice(0, 5)} testId="signup-summary-included" />
      <SummaryChips label="Your setup" chips={[form.business.trim() || "Your business", typeLabel(form.type) ?? "Business type", form.gstin.trim() ? "GST invoices" : "No GSTIN yet"]} />
      <SummaryRows rows={[
        { label: "Team members", value: limit(plan.limits.users) },
        { label: "Customers", value: limit(plan.limits.customers) },
        { label: "Invoices", value: limit(plan.limits.invoices_per_month, " / month") },
        { label: "AI requests", value: limit(plan.limits.ai_requests_per_month, " / month") },
      ]} />
      <SummaryTotal
        label="To pay today"
        value="₹0"
        testId="signup-summary-total"
        note={trial
          ? `No card needed. After ${plan.trial_days} days, keep ${plan.name} for ${formatINR(plan.price_with_gst_paise)}/month (incl. GST) with autopay — or do nothing and move to Free.`
          : "Free forever. Upgrade whenever you need more."}
      />
    </SummaryCard>
  );
}
