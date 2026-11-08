import { useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowRight, Eye, EyeOff, ShieldCheck, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { AgentIcon, Logo, PhaseTag } from "@/components/common";
import { Field, SimpleSelect, businessTypes, inputCls } from "@/components/fields";
import { agents, plans } from "@/lib/demo-data";
import { EMAIL_REGEX, GSTIN_REGEX, passwordStrength } from "@/lib/format";
import { cn } from "@/lib/utils";
import { apiPost } from "@/lib/api";
import { ME_KEY, errorMessage, useMe } from "@/lib/auth";
import type { MeOut, RegisterIn } from "@/lib/auth";
import { beginSession } from "@/lib/session";

const strengthLabel = ["Too weak", "Weak", "Fair", "Good", "Strong"];
const strengthColor = ["bg-red-400", "bg-red-400", "bg-amber-400", "bg-sky-400", "bg-emerald-400"];

export function FormError({ message, testId }: { message: string; testId: string }) {
  return (
    <div role="alert" className="flex gap-2.5 rounded-xl border border-red-500/40 bg-red-500/[0.08] p-3 text-xs text-red-200" data-testid={testId}>
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <p>{message}</p>
    </div>
  );
}

function SidePanel({ mode }: { mode: "login" | "register" }) {
  return (
    <div className="relative hidden overflow-hidden border-r border-slate-800 bg-[#0E1424] lg:flex lg:flex-col lg:justify-between lg:p-12">
      <div className="grid-bg absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_80%_70%_at_30%_30%,black,transparent)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_20%_10%,rgba(56,189,248,0.12),transparent_60%),radial-gradient(ellipse_60%_50%_at_90%_90%,rgba(167,139,250,0.12),transparent_60%)]" />
      <div className="relative"><Logo /></div>
      <div className="relative">
        <p className="eyebrow mb-4">{mode === "login" ? "Welcome back" : "Hire your AI workforce"}</p>
        <h2 className="max-w-md text-4xl font-semibold leading-tight tracking-tight text-white">
          {mode === "login" ? "Your dashboard is waiting." : "One business. A smarter foundation."}
        </h2>
        <div className="mt-8 flex flex-col gap-3">
          {agents.map((a, i) => (
            <motion.div
              key={a.key}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.1 + i * 0.07, duration: 0.35 }}
              className="glass flex max-w-md items-center gap-3 rounded-xl p-3"
            >
              <AgentIcon agent={a.key} />
              <div>
                <p className="text-sm font-medium text-slate-100">AI {a.name}</p>
                <p className="text-xs text-slate-500">{a.skills.join(" · ")}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
      <p className="relative flex items-center gap-2 text-xs text-slate-500"><ShieldCheck className="size-4 text-emerald-300" /> Passwords are hashed on the server. Each business only ever sees its own data.</p>
    </div>
  );
}

function PasswordInput({ id, value, onChange, invalid, testId, placeholder }: { id: string; value: string; onChange: (v: string) => void; invalid?: boolean; testId: string; placeholder?: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} data-testid={testId} className={cn(inputCls, "pr-10")} placeholder={placeholder} autoComplete={id === "password" && testId.startsWith("login") ? "current-password" : "new-password"} />
      <button type="button" onClick={() => setShow((v) => !v)} data-testid={`${testId}-toggle`} aria-label="Toggle password visibility" className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded text-slate-500 hover:text-slate-200">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

export default function Auth({ mode }: { mode: "login" | "register" }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const planKey = params.get("plan");
  const plan = plans.find((p) => p.key === planKey);
  const requestedNext = params.get('next') ?? '';
  const next = requestedNext.startsWith('/join?token=') ? requestedNext : '/app/overview';

  const [f, setF] = useState({ business: "", owner: "", email: "", type: "", gstin: "", password: "", confirm: "", terms: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const qc = useQueryClient();
  const me = useMe();
  const auth = useMutation({
    mutationFn: () => {
      if (mode === "login") return apiPost<MeOut>("/auth/login", { email: f.email.trim(), password: f.password });
      const body: RegisterIn = {
        business_name: f.business.trim(),
        owner_name: f.owner.trim(),
        email: f.email.trim(),
        business_type: f.type,
        gstin: f.gstin.trim() ? f.gstin.trim().toUpperCase() : null,
        password: f.password,
        plan: plan ? (plan.key as RegisterIn["plan"]) : "free",
      };
      return apiPost<MeOut>("/auth/register", body);
    },
    onSuccess: (data) => {
      beginSession();
      qc.setQueryData(ME_KEY, data);
      toast.success(mode === "login" ? `Welcome back, ${data.user.name.split(" ")[0]}` : `${data.organization.name} is ready`, {
        description: mode === "login" ? undefined : "Your account is created. Start by adding your first customer.",
      });
      navigate(next, { replace: true });
    },
  });
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((s) => ({ ...s, [k]: v }));
  const strength = passwordStrength(f.password);

  const validate = () => {
    const e: Record<string, string> = {};
    if (!EMAIL_REGEX.test(f.email.trim())) e.email = "Enter a valid email address";
    if (mode === "login") {
      if (!f.password) e.password = "Enter your password";
    } else {
      if (f.business.trim().length < 2) e.business = "Business name is required";
      if (f.owner.trim().length < 2) e.owner = "Your name is required";
      if (!f.type) e.type = "Choose your business type";
      if (f.gstin && !GSTIN_REGEX.test(f.gstin.trim().toUpperCase())) e.gstin = "GSTIN format looks wrong (e.g. 29ABCPN1234F1Z5)";
      if (strength < 3) e.password = "Use 8+ characters with upper & lower case and a number";
      if (f.confirm !== f.password) e.confirm = "Passwords do not match";
      if (!f.terms) e.terms = "Please accept the terms to continue";
    }
    return e;
  };

  const onSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) return;
    auth.mutate();
  };

  if (me.data) return <Navigate to={next} replace />;

  return (
    <div className="grid min-h-screen bg-[#0B0F19] lg:grid-cols-[1fr_1.05fr]">
      <SidePanel mode={mode} />
      <div className="flex flex-col px-5 py-8 sm:px-10 lg:px-16">
        <div className="flex items-center justify-between">
          <div className="lg:hidden"><Logo /></div>
          <Link to="/" data-testid="auth-back-home" className="ml-auto text-xs text-slate-400 hover:text-slate-200">Back to home</Link>
        </div>
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="mx-auto my-auto w-full max-w-md py-10">
          <h1 className="text-3xl font-semibold tracking-tight text-white" data-testid="auth-title">{mode === "login" ? "Log in" : "Create your account"}</h1>
          <p className="mt-2 text-sm text-slate-400">
            {mode === "login" ? "New to MAXIMUMOS? " : "Already have an account? "}
            <Link to={`${mode === 'login' ? '/register' : '/login'}${requestedNext ? `?next=${encodeURIComponent(next)}` : ''}`} data-testid="auth-switch-link" className="text-sky-400 hover:text-sky-300">
              {mode === "login" ? "Create a free account" : "Log in"}
            </Link>
          </p>
          {plan && mode === "register" && (
            <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-slate-300" data-testid="register-selected-plan">
              Plan interest: <b className="text-white">{plan.name} · ₹{plan.price.toLocaleString("en-IN")}/month</b><span data-testid="registration-free-plan-note">Your account starts on Free; no payment is taken.</span>
              {plan.price > 0 && <PhaseTag phase={7} label="Billing in" />}
            </div>
          )}
          <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4" data-testid={`${mode}-form`}>
            {mode === "register" && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Business name" htmlFor="business" error={errors.business}>
                    <input id="business" value={f.business} onChange={(e) => set("business")(e.target.value)} aria-invalid={!!errors.business} data-testid="register-business-input" className={inputCls} placeholder="e.g. Sharma Coaching" />
                  </Field>
                  <Field label="Your name" htmlFor="owner" error={errors.owner}>
                    <input id="owner" value={f.owner} onChange={(e) => set("owner")(e.target.value)} aria-invalid={!!errors.owner} data-testid="register-owner-input" className={inputCls} placeholder="Full name" />
                  </Field>
                </div>
                <Field label="Business type" htmlFor="type" error={errors.type}>
                  <SimpleSelect id="type" value={f.type} onChange={set("type")} options={businessTypes} placeholder="Choose a type" testId="register-type-select" invalid={!!errors.type} />
                </Field>
              </>
            )}
            <Field label="Email" htmlFor="email" error={errors.email}>
              <input id="email" type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} aria-invalid={!!errors.email} data-testid={`${mode}-email-input`} className={inputCls} placeholder="you@business.in" />
            </Field>
            {mode === "register" && (
              <Field label="GSTIN (optional)" htmlFor="gstin" error={errors.gstin} hint="15 characters — format check only; verification with the GST portal is not connected.">
                <input id="gstin" value={f.gstin} onChange={(e) => set("gstin")(e.target.value.toUpperCase())} maxLength={15} aria-invalid={!!errors.gstin} data-testid="register-gstin-input" className={cn(inputCls, "font-mono tracking-wider")} placeholder="29ABCPN1234F1Z5" />
              </Field>
            )}
            <Field
              label="Password"
              htmlFor="password"
              error={errors.password}
              hint={mode === "register" && f.password ? (
                <div className="flex items-center gap-2" data-testid="password-strength">
                  <div className="flex flex-1 gap-1">
                    {[0, 1, 2, 3].map((i) => <span key={i} className={cn("h-1 flex-1 rounded-full transition-colors duration-200", i < strength ? strengthColor[strength] : "bg-slate-800")} />)}
                  </div>
                  <span data-testid="password-strength-label">{strengthLabel[strength]}</span>
                </div>
              ) : undefined}
            >
              <PasswordInput id="password" value={f.password} onChange={set("password")} invalid={!!errors.password} testId={`${mode}-password-input`} placeholder={mode === "register" ? "Min. 8 characters" : "Your password"} />
            </Field>
            {mode === "register" && (
              <>
                <Field label="Confirm password" htmlFor="confirm" error={errors.confirm}>
                  <PasswordInput id="confirm" value={f.confirm} onChange={set("confirm")} invalid={!!errors.confirm} testId="register-confirm-input" />
                </Field>
                <div>
                  <label className="flex items-start gap-2.5 text-xs text-slate-400">
                    <Checkbox checked={f.terms} onCheckedChange={(v) => set("terms")(v === true)} data-testid="register-terms-checkbox" className="mt-0.5" />
                    I agree to the Terms and Privacy Policy (to be published before launch).
                  </label>
                  {errors.terms && <p className="mt-1 text-xs text-red-300" data-testid="terms-error">{errors.terms}</p>}
                </div>
              </>
            )}
            {mode === "login" && (
              <div className="flex justify-end">
                <Link to="/forgot-password" data-testid="login-forgot-password" className="text-xs text-slate-400 hover:text-sky-300">Forgot password?</Link>
              </div>
            )}
            {auth.isError && <FormError message={errorMessage(auth.error)} testId={`${mode}-server-error`} />}
            <Button type="submit" disabled={auth.isPending} data-testid={`${mode}-submit-button`} className="h-11 gap-2 bg-sky-500 text-[#0B0F19] hover:bg-sky-400">
              {auth.isPending ? (mode === "login" ? "Logging in…" : "Creating account…") : mode === "login" ? "Log in" : "Create account"} <ArrowRight className="size-4" />
            </Button>
          </form>
        </motion.div>
      </div>
    </div>
  );
}
