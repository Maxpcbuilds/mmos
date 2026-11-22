import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowLeft, MailCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/common";
import { Field, inputCls } from "@/components/fields";
import { FormError } from "@/components/auth/AuthForms";
import { apiPost } from "@/lib/api";
import { ME_KEY, errorMessage } from "@/lib/auth";
import type { MessageOut } from "@/lib/auth";
import { EMAIL_REGEX, passwordStrength } from "@/lib/format";

const pageEnter = { opacity: 0, y: 12 };
const pageVisible = { opacity: 1, y: 0 };
const pageTransition = { duration: 0.35 };

function Shell({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col bg-app px-5 py-8 sm:px-10">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_15%_0%,rgba(12,150,156,0.05),transparent_60%)]" />
      <div className="relative flex items-center justify-between">
        <Logo />
        <Link to="/login" data-testid="recovery-back-login" className="flex items-center gap-1.5 text-xs text-neutral-600 hover:text-neutral-800">
          <ArrowLeft className="size-3.5" /> Back to log in
        </Link>
      </div>
      <motion.div initial={pageEnter} animate={pageVisible} transition={pageTransition} className="relative mx-auto my-auto w-full max-w-md py-10">
        <h1 className="text-3xl font-semibold tracking-tight text-neutral-900" data-testid="recovery-title">{title}</h1>
        <p className="mt-2 text-sm text-neutral-600">{sub}</p>
        <div className="mt-6">{children}</div>
      </motion.div>
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const send = useMutation({ mutationFn: () => apiPost<MessageOut>("/auth/forgot-password", { email: email.trim() }) });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!EMAIL_REGEX.test(email.trim())) return setError("Enter a valid email address");
    setError("");
    send.mutate();
  };

  return (
    <Shell title="Reset your password" sub="Enter the email you signed up with. We'll send a link that works once and expires in 30 minutes.">
      {send.isSuccess ? (
        <div className="glass flex gap-3 rounded-xl p-4 text-sm text-neutral-800" data-testid="forgot-success">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-emerald-700" />
          <p>{send.data.message} Check your inbox and spam folder.</p>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4" data-testid="forgot-form">
          <Field label="Email" htmlFor="fp-email" error={error}>
            <input id="fp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!error} className={inputCls} placeholder="you@business.in" data-testid="forgot-email-input" autoComplete="email" />
          </Field>
          {send.isError && <FormError message={errorMessage(send.error)} testId="forgot-server-error" />}
          <Button type="submit" disabled={send.isPending} className="h-11 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="forgot-submit-button">
            {send.isPending ? "Sending…" : "Send reset link"}
          </Button>
        </form>
      )}
    </Shell>
  );
}

export function ResetPassword() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const navigate = useNavigate();
  const [f, setF] = useState({ password: "", confirm: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const reset = useMutation({
    mutationFn: () => apiPost<MessageOut>("/auth/reset-password", { token, password: f.password }),
    onSuccess: (d) => {
      qc.clear();
      qc.setQueryData(ME_KEY, null);
      toast.success(d.message);
      navigate("/login", { replace: true });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (passwordStrength(f.password) < 3) er.password = "Use 8+ characters with upper & lower case and a number";
    if (f.confirm !== f.password) er.confirm = "Passwords do not match";
    setErrors(er);
    if (Object.keys(er).length) return;
    reset.mutate();
  };

  if (!token) {
    return (
      <Shell title="Link missing" sub="This page needs the link from your reset email.">
        <Link to="/forgot-password" className="text-sm text-brand-600 hover:text-brand-700" data-testid="reset-request-new">Request a new reset link</Link>
      </Shell>
    );
  }

  return (
    <Shell title="Choose a new password" sub="After saving, you'll be signed out everywhere and can log in with the new password.">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4" data-testid="reset-form">
        <Field label="New password" htmlFor="rp-password" error={errors.password}>
          <input id="rp-password" type="password" value={f.password} onChange={(e) => setF((s) => ({ ...s, password: e.target.value }))} aria-invalid={!!errors.password} className={inputCls} data-testid="reset-password-input" autoComplete="new-password" />
        </Field>
        <Field label="Confirm new password" htmlFor="rp-confirm" error={errors.confirm}>
          <input id="rp-confirm" type="password" value={f.confirm} onChange={(e) => setF((s) => ({ ...s, confirm: e.target.value }))} aria-invalid={!!errors.confirm} className={inputCls} data-testid="reset-confirm-input" autoComplete="new-password" />
        </Field>
        {reset.isError && <FormError message={errorMessage(reset.error)} testId="reset-server-error" />}
        <Button type="submit" disabled={reset.isPending} className="h-11 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="reset-submit-button">
          {reset.isPending ? "Saving…" : "Save new password"}
        </Button>
        {reset.isError && <Link to="/forgot-password" className="text-xs text-brand-600 hover:text-brand-700" data-testid="reset-request-new">Request a new reset link</Link>}
      </form>
    </Shell>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const qc = useQueryClient();
  const verify = useMutation({
    mutationFn: () => apiPost<MessageOut>("/auth/verify-email", { token }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ME_KEY }),
  });

  return (
    <Shell title="Verify your email" sub="Confirming the link from your welcome email.">
      {!token || verify.isError ? (
        <div className="flex flex-col gap-3" data-testid="verify-error">
          <FormError message={token ? errorMessage(verify.error) : "This page needs the link from your verification email."} testId="verify-error-message" />
          <p className="text-sm text-neutral-600">Log in and use “Resend email” on the banner to get a fresh link.</p>
        </div>
      ) : verify.isSuccess ? (
        <div className="flex flex-col gap-4" data-testid="verify-success">
          <div className="glass flex gap-3 rounded-xl p-4 text-sm text-neutral-800">
            <MailCheck className="mt-0.5 size-5 shrink-0 text-emerald-700" />
            <p>{verify.data.message}</p>
          </div>
          <Link to="/app/overview" className="text-sm text-brand-600 hover:text-brand-700" data-testid="verify-continue">Continue to your dashboard</Link>
        </div>
      ) : (
        <Button disabled={verify.isPending} onClick={() => verify.mutate()} className="bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="verify-confirm-button">{verify.isPending ? 'Verifying…' : 'Verify my email'}</Button>
      )}
    </Shell>
  );
}
