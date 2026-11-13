import { useState } from "react";
import type { FormEventHandler, ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Eye, EyeOff, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, SimpleSelect, businessTypes, inputCls } from "@/components/fields";
import { passwordStrength } from "@/lib/format";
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
};

type SetField = (key: keyof AuthFormState) => (value: string | boolean) => void;
type PlanSelection = { name: string; key: string; price_inr: number; trial_days: number } | undefined;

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
      <button type="button" onClick={() => setShow((visible) => !visible)} data-testid={`${testId}-toggle`} aria-label="Toggle password visibility" className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded text-slate-500 hover:text-slate-200">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

function SubmitButton({ pending, pendingLabel, label }: { pending: boolean; pendingLabel: string; label: string }) {
  return (
    <Button type="submit" disabled={pending} data-testid={`${label === "Log in" ? "login" : "register"}-submit-button`} className="h-11 gap-2 bg-sky-500 text-[#0B0F19] hover:bg-sky-400">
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
        <input id="email" type="email" value={form.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={!!errors.email} data-testid="login-email-input" className={inputCls} placeholder="you@business.in" />
      </Field>
      <Field label="Password" htmlFor="password" error={errors.password}>
        <PasswordInput id="password" value={form.password} onChange={(value) => set("password")(value)} invalid={!!errors.password} testId="login-password-input" placeholder="Your password" autoComplete="current-password" />
      </Field>
      <div className="flex justify-end">
        <Link to="/forgot-password" data-testid="login-forgot-password" className="text-xs text-slate-400 hover:text-sky-300">Forgot password?</Link>
      </div>
      {serverError && <FormError message={serverError} testId="login-server-error" />}
      <SubmitButton pending={pending} pendingLabel="Logging in…" label="Log in" />
    </form>
  );
}

function StrengthMeter({ password }: { password: string }) {
  if (!password) return null;
  const strength = passwordStrength(password);
  const labels = ["Too weak", "Weak", "Fair", "Good", "Strong"];
  const colors = ["bg-red-400", "bg-red-400", "bg-amber-400", "bg-sky-400", "bg-emerald-400"];
  return (
    <div className="flex items-center gap-2" data-testid="password-strength">
      <div className="flex flex-1 gap-1">
        {[0, 1, 2, 3].map((index) => <span key={index} className={cn("h-1 flex-1 rounded-full transition-colors duration-200", index < strength ? colors[strength] : "bg-slate-800")} />)}
      </div>
      <span data-testid="password-strength-label">{labels[strength]}</span>
    </div>
  );
}

export function RegisterForm({ form, errors, set, onSubmit, pending, serverError, plan }: FormProps & { plan: PlanSelection }) {
  const passwordHint: ReactNode = <StrengthMeter password={form.password} />;
  return (
    <>
      {plan && (
        <div className={cn("mt-4 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs text-slate-300", plan.trial_days > 0 ? "border-violet-500/40 bg-violet-500/[0.07]" : "border-slate-800 bg-[#111827]")} data-testid="register-selected-plan">
          {plan.trial_days > 0 ? (
            <>
              <b className="text-white">{plan.trial_days}-day free {plan.name} trial</b>
              <span data-testid="registration-free-plan-note">Starts as soon as you sign up — no card needed. Afterwards, set up autopay to keep it, or simply stay on Free.</span>
            </>
          ) : (
            <>
              Plan interest: <b className="text-white">{plan.name} · ₹{plan.price_inr.toLocaleString("en-IN")}/month</b>
              <span data-testid="registration-free-plan-note">{plan.price_inr > 0 ? `Your account starts on Free; upgrade to ${plan.name} from Settings → Plan & billing.` : "Free forever — no card needed."}</span>
            </>
          )}
        </div>
      )}
      <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4" data-testid="register-form">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name" htmlFor="business" error={errors.business}>
            <input id="business" value={form.business} onChange={(e) => set("business")(e.target.value)} aria-invalid={!!errors.business} data-testid="register-business-input" className={inputCls} placeholder="e.g. Sharma Coaching" />
          </Field>
          <Field label="Your name" htmlFor="owner" error={errors.owner}>
            <input id="owner" value={form.owner} onChange={(e) => set("owner")(e.target.value)} aria-invalid={!!errors.owner} data-testid="register-owner-input" className={inputCls} placeholder="Full name" />
          </Field>
        </div>
        <Field label="Business type" htmlFor="type" error={errors.type}>
          <SimpleSelect id="type" value={form.type} onChange={(value) => set("type")(value)} options={businessTypes} placeholder="Choose a type" testId="register-type-select" invalid={!!errors.type} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email}>
          <input id="email" type="email" value={form.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={!!errors.email} data-testid="register-email-input" className={inputCls} placeholder="you@business.in" />
        </Field>
        <Field label="GSTIN (optional)" htmlFor="gstin" error={errors.gstin} hint="15 characters — format check only; verification with the GST portal is not connected.">
          <input id="gstin" value={form.gstin} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} maxLength={15} aria-invalid={!!errors.gstin} data-testid="register-gstin-input" className={cn(inputCls, "font-mono tracking-wider")} placeholder="29ABCPN1234F1Z5" />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password} hint={passwordHint}>
          <PasswordInput id="password" value={form.password} onChange={(value) => set("password")(value)} invalid={!!errors.password} testId="register-password-input" placeholder="Min. 8 characters" autoComplete="new-password" />
        </Field>
        <Field label="Confirm password" htmlFor="confirm" error={errors.confirm}>
          <PasswordInput id="confirm" value={form.confirm} onChange={(value) => set("confirm")(value)} invalid={!!errors.confirm} testId="register-confirm-input" autoComplete="new-password" />
        </Field>
        <div>
          <label className="flex items-start gap-2.5 text-xs text-slate-400">
            <Checkbox checked={form.terms} onCheckedChange={(value) => set("terms")(value === true)} data-testid="register-terms-checkbox" className="mt-0.5" />
            <span>
              I agree to the <a href="/terms" target="_blank" rel="noopener" className="text-sky-300 underline-offset-2 hover:underline" data-testid="register-terms-link">Terms of Service</a> and
              {" "}<a href="/privacy" target="_blank" rel="noopener" className="text-sky-300 underline-offset-2 hover:underline" data-testid="register-privacy-link">Privacy Policy</a>, and I am 18 or older.
            </span>
          </label>
          {errors.terms && <p className="mt-1 text-xs text-red-300" data-testid="terms-error">{errors.terms}</p>}
        </div>
        {serverError && <FormError message={serverError} testId="register-server-error" />}
        <SubmitButton pending={pending} pendingLabel="Creating account…" label="Create account" />
      </form>
    </>
  );
}