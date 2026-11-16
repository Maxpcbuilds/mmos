import { useState } from "react";
import type { FormEventHandler } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Eye, EyeOff, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, businessTypes, inputCls } from "@/components/fields";
import { ChoicePills, Question, SummaryCard, SummaryChips, SummaryList, SummaryRows, SummaryTotal } from "@/components/flow";
import { trialAiRequests, trialPlansOf } from "@/lib/billing";
import type { Catalog, PlanOut } from "@/lib/billing";
import { trialBadge } from "@/components/billing/Plans";
import type { MfaCodeIn } from "@/lib/auth";
import { formatINR, passwordStrength } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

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
  const { t } = useT();
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} data-testid={testId} className={cn(inputCls, "pr-10")} placeholder={placeholder} autoComplete={autoComplete} />
      <button type="button" onClick={() => setShow((visible) => !visible)} data-testid={`${testId}-toggle`} aria-label={t("Toggle password visibility")} className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded text-neutral-500 hover:text-neutral-200">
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
  const { t } = useT();
  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4" data-testid="login-form">
      <Field label={t("Email")} htmlFor="email" error={errors.email}>
        <input id="email" type="email" value={form.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={!!errors.email} data-testid="login-email-input" className={inputCls} placeholder="you@business.in" autoComplete="username" />
      </Field>
      <Field label={t("Password")} htmlFor="password" error={errors.password}>
        <PasswordInput id="password" value={form.password} onChange={(value) => set("password")(value)} invalid={!!errors.password} testId="login-password-input" placeholder={t("Your password")} autoComplete="current-password" />
      </Field>
      <div className="flex justify-end">
        <Link to="/forgot-password" data-testid="login-forgot-password" className="text-xs text-neutral-400 hover:text-mint-300">{t("Forgot password?")}</Link>
      </div>
      {serverError && <FormError message={serverError} testId="login-server-error" />}
      <SubmitButton pending={pending} pendingLabel={t("Logging in…")} label={t("Log in")} testId="login-submit-button" />
    </form>
  );
}

/** Second step of logging in when two-step sign-in is on: the authenticator code, or a recovery code. */
export function TwoStepLoginForm({ onSubmit, pending, serverError, onBack }: {
  onSubmit: (body: MfaCodeIn) => void; pending: boolean; serverError: string | null; onBack: () => void;
}) {
  const { t } = useT();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const submit: FormEventHandler<HTMLFormElement> = (e) => {
    e.preventDefault();
    const value = code.trim();
    const ok = recovery ? value.replace(/[^a-z0-9]/gi, "").length === 10 : value.replace(/\D/g, "").length === 6;
    if (!ok) { setError(recovery ? t("Enter a recovery code, like abcde-fghjk") : t("Enter the 6-digit code")); return; }
    setError("");
    onSubmit(recovery ? { recovery_code: value } : { code: value.replace(/\D/g, "") });
  };
  return (
    <form onSubmit={submit} noValidate className="mt-6 flex flex-col gap-4" data-testid="two-step-form">
      <Field label={recovery ? t("Recovery code") : t("6-digit code")} htmlFor="two-step-code" error={error}>
        <input id="two-step-code" value={code} onChange={(e) => { setCode(e.target.value); setError(""); }} inputMode={recovery ? "text" : "numeric"}
          autoComplete="one-time-code" maxLength={recovery ? 24 : 8} autoFocus placeholder={recovery ? "abcde-fghjk" : "123 456"} aria-invalid={!!error}
          className={cn(inputCls, "text-center font-mono text-lg tracking-[0.3em]")} data-testid="two-step-code-input" />
      </Field>
      {serverError && <FormError message={serverError} testId="two-step-server-error" />}
      <SubmitButton pending={pending} pendingLabel={t("Checking…")} label={t("Verify and log in")} testId="two-step-submit" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="text-xs text-neutral-500 hover:text-neutral-300" data-testid="two-step-back">{t("Back")}</button>
        <button type="button" onClick={() => { setRecovery((v) => !v); setCode(""); setError(""); }} className="text-xs text-neutral-400 hover:text-mint-300" data-testid="two-step-use-recovery">
          {recovery ? t("Use my authenticator app instead") : t("Lost your phone? Use a recovery code")}
        </button>
      </div>
    </form>
  );
}

function StrengthMeter({ password }: { password: string }) {
  const { t } = useT();
  if (!password) return null;
  const strength = passwordStrength(password);
  const labels = [t("Too weak"), t("Weak"), t("Fair"), t("Good"), t("Strong")];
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
  const { t, tx } = useT();
  const trials = trialPlansOf(catalog);
  const planOptions = [
    { value: "free", label: "Free", hint: `₹0 · ${t("free forever")}` },
    ...trials.map((p) => ({ value: p.key, label: t("{plan} trial", { plan: p.name }), hint: p.trial_days === 30 ? t("1 month free · no card") : t("{n} days free · no card", { n: p.trial_days }) })),
  ];
  const typeOptions = businessTypes.map((o) => ({ ...o, label: t(o.label) }));
  return (
    <form onSubmit={onSubmit} noValidate className="mt-8 flex flex-col gap-7" data-testid="register-form">
      {step === 1 ? (
        <>
          <Field label={t("Business name")} htmlFor="business" error={errors.business}>
            <input id="business" value={form.business} onChange={(e) => set("business")(e.target.value)} aria-invalid={!!errors.business} data-testid="register-business-input" className={inputCls} placeholder={t("e.g. Sharma Coaching")} autoComplete="organization" />
          </Field>
          <Question title={t("What kind of business is it?")} error={errors.type}>
            <ChoicePills value={form.type} onChange={(value) => set("type")(value)} options={typeOptions} testId="register-type-select" label={t("Business type")} invalid={!!errors.type} />
          </Question>
          <Question title={t("How do you want to start?")} hint={t("You can change plan any time from Settings → Plan & billing.")}>
            <ChoicePills value={form.plan} onChange={(value) => set("plan")(value)} options={planOptions} testId="register-plan" label={t("Plan")} />
            {interestPlan && interestPlan.key !== "free" && !interestPlan.trial_days && (
              <p className="text-xs text-neutral-400" data-testid="registration-free-plan-note">{t("You picked {plan} on the pricing page: start here, then upgrade from Settings → Plan & billing.", { plan: interestPlan.name })}</p>
            )}
          </Question>
          <Field label={t("GSTIN (optional)")} htmlFor="gstin" error={errors.gstin} hint={t("Add it to put GST on your invoices. You can add it later in Settings.")}>
            <input id="gstin" value={form.gstin} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} maxLength={15} aria-invalid={!!errors.gstin} data-testid="register-gstin-input" className={cn(inputCls, "font-mono tracking-wider")} placeholder="29ABCPN1234F1Z5" />
          </Field>
          <SubmitButton pending={false} pendingLabel="" label={t("Continue")} testId="register-next-button" className="h-12 w-full text-[0.95rem]" />
        </>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("Your name")} htmlFor="owner" error={errors.owner}>
              <input id="owner" value={form.owner} onChange={(e) => set("owner")(e.target.value)} aria-invalid={!!errors.owner} data-testid="register-owner-input" className={inputCls} placeholder={t("Full name")} autoComplete="name" />
            </Field>
            <Field label={t("Email")} htmlFor="email" error={errors.email}>
              <input id="email" type="email" value={form.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={!!errors.email} data-testid="register-email-input" className={inputCls} placeholder="you@business.in" autoComplete="email" />
            </Field>
          </div>
          <Field label={t("Password")} htmlFor="password" error={errors.password} hint={<StrengthMeter password={form.password} />}>
            <PasswordInput id="password" value={form.password} onChange={(value) => set("password")(value)} invalid={!!errors.password} testId="register-password-input" placeholder={t("Min. 8 characters")} autoComplete="new-password" />
          </Field>
          <Field label={t("Confirm password")} htmlFor="confirm" error={errors.confirm}>
            <PasswordInput id="confirm" value={form.confirm} onChange={(value) => set("confirm")(value)} invalid={!!errors.confirm} testId="register-confirm-input" autoComplete="new-password" />
          </Field>
          <div>
            <label className="flex items-start gap-2.5 text-xs text-neutral-400">
              <Checkbox checked={form.terms} onCheckedChange={(value) => set("terms")(value === true)} data-testid="register-terms-checkbox" className="mt-0.5" />
              {/* The Terms and Privacy Policy themselves stay in English (the legal text that applies). */}
              <span>
                {tx("I agree to the {terms} and {privacy}, and I am 18 or older.", {
                  terms: <a href="/terms" target="_blank" rel="noopener" className="text-mint-300 underline-offset-2 hover:underline" data-testid="register-terms-link">{t("Terms of Service")}</a>,
                  privacy: <a href="/privacy" target="_blank" rel="noopener" className="text-mint-300 underline-offset-2 hover:underline" data-testid="register-privacy-link">{t("Privacy Policy")}</a>,
                })}
              </span>
            </label>
            {errors.terms && <p className="mt-1 text-xs text-red-300" data-testid="terms-error">{errors.terms}</p>}
          </div>
          {serverError && <FormError message={serverError} testId="register-server-error" />}
          <div className="flex flex-col-reverse gap-3 sm:flex-row">
            <Button type="button" variant="outline" onClick={onBack} className="h-12 gap-1.5 sm:w-32" data-testid="register-back-button"><ArrowLeft className="size-4" /> {t("Back")}</Button>
            <SubmitButton pending={pending} pendingLabel={t("Creating account…")} label={t("Create account")} testId="register-submit-button" className="h-12 flex-1 text-[0.95rem]" />
          </div>
        </>
      )}
    </form>
  );
}

const typeLabel = (value: string) => businessTypes.find((type) => type.value === value)?.label;

/** The light card beside sign-up: the plan they're starting on, what it includes, and what it costs today (₹0). */
export function SignupSummary({ form, catalog }: { form: AuthFormState; catalog: Catalog | undefined }) {
  const { t } = useT();
  const plan = catalog?.plans.find((p) => p.key === form.plan) ?? catalog?.plans.find((p) => p.key === "free");
  if (!plan) return <SummaryCard title="MAXIMUMOS" testId="signup-summary"><p className="mt-3 text-sm text-neutral-600">{t("Loading plans…")}</p></SummaryCard>;
  const trial = plan.trial_days > 0;
  const ai = trial ? trialAiRequests(catalog, plan) : plan.limits.ai_requests_per_month;
  const limit = (value: number | null, perMonth = false) => (value == null ? t("Unlimited") : perMonth ? t("{n} / month", { n: value.toLocaleString("en-IN") }) : value.toLocaleString("en-IN"));
  const type = typeLabel(form.type);
  return (
    <SummaryCard
      testId="signup-summary"
      eyebrow={<span className="inline-flex rounded-full bg-mint-600/10 px-2.5 py-1 text-[11px] font-semibold text-mint-800">{trial ? trialBadge(t, plan.trial_days) : t("Free forever")}</span>}
      title="MAXIMUMOS"
      accent={trial ? t("{plan} trial", { plan: plan.name }) : plan.name}
    >
      <p className="mt-1 text-sm text-neutral-600">{t(plan.tagline)}</p>
      <SummaryList items={plan.included.slice(0, 5).map((item) => t(item))} testId="signup-summary-included" />
      <SummaryChips label={t("Your setup")} chips={[form.business.trim() || t("Your business"), type ? t(type) : t("Business type"), form.gstin.trim() ? t("GST invoices") : t("No GSTIN yet")]} />
      <SummaryRows rows={[
        { label: t("Team members"), value: limit(plan.limits.users) },
        { label: t("Customers"), value: limit(plan.limits.customers) },
        { label: t("Invoices"), value: limit(plan.limits.invoices_per_month, true) },
        { label: t("AI requests"), value: limit(ai, true) },
      ]} />
      <SummaryTotal
        label={t("To pay today")}
        value="₹0"
        testId="signup-summary-total"
        note={trial
          ? t("No card needed. After {n} days, keep {plan} for {price}/month with autopay — or do nothing and move to Free.", { n: plan.trial_days, plan: plan.name, price: formatINR(plan.price_with_gst_paise) })
            + (ai < plan.limits.ai_requests_per_month ? ` ${t("The free trial includes {n} AI requests; {plan} gives {full} a month once you pay.", { n: ai.toLocaleString("en-IN"), plan: plan.name, full: plan.limits.ai_requests_per_month.toLocaleString("en-IN") })}` : "")
          : t("Free forever. Upgrade whenever you need more.")}
      />
    </SummaryCard>
  );
}
