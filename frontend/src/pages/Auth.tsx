import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MotionConfig, motion } from "motion/react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { AgentIcon, Logo } from "@/components/common";
import { EMPTY_AUTH_FORM, LoginForm, RegisterForm, SignupSummary } from "@/components/auth/AuthForms";
import { StepProgress } from "@/components/flow";
import { usePlatformStatus } from "@/lib/platform";
import type { AuthFormState } from "@/components/auth/AuthForms";
import { agents } from "@/lib/agents";
import { usePlans } from "@/lib/billing";
import { EMAIL_REGEX, GSTIN_REGEX, passwordStrength } from "@/lib/format";
import { apiPost, warmCsrf } from "@/lib/api";
import { preloadPages } from "@/lib/pages";
import { ME_KEY, errorMessage, useMe } from "@/lib/auth";
import type { MeOut, RegisterIn } from "@/lib/auth";
import { beginSession } from "@/lib/session";

const pageEnter = { opacity: 0, y: 12 };
const pageVisible = { opacity: 1, y: 0 };
const pageTransition = { duration: 0.35 };
const sidePanelItemEnter = { opacity: 0, x: -12 };
const sidePanelItemVisible = { opacity: 1, x: 0 };
const sidePanelItemTransition = (index: number) => ({ delay: 0.1 + index * 0.07, duration: 0.35 });

const authCopy = {
  login: { eyebrow: "Welcome back", heading: "Your dashboard is waiting.", title: "Log in", prompt: "New to MAXIMUMOS? ", switchLabel: "Create a free account" },
  register: { eyebrow: "Hire your AI workforce", heading: "One business. A smarter foundation.", title: "Create your account", prompt: "Already have an account? ", switchLabel: "Log in" },
} as const;

/** Login checks, or the checks for one sign-up step (1: the business, 2: the login). */
function validateAuthForm(mode: "login" | "register", form: AuthFormState, step: 1 | 2 = 2): Record<string, string> {
  const errors: Record<string, string> = {};
  if (mode === "register" && step === 1) {
    if (form.business.trim().length < 2) errors.business = "Business name is required";
    if (!form.type) errors.type = "Choose your business type";
    if (form.gstin && !GSTIN_REGEX.test(form.gstin.trim().toUpperCase())) errors.gstin = "GSTIN format looks wrong (e.g. 29ABCPN1234F1Z5)";
    return errors;
  }
  if (!EMAIL_REGEX.test(form.email.trim())) errors.email = "Enter a valid email address";
  if (mode === "login") {
    if (!form.password) errors.password = "Enter your password";
    return errors;
  }
  if (form.owner.trim().length < 2) errors.owner = "Your name is required";
  if (passwordStrength(form.password) < 3) errors.password = "Use 8+ characters with upper & lower case and a number";
  if (form.confirm !== form.password) errors.confirm = "Passwords do not match";
  if (!form.terms) errors.terms = "Please accept the terms to continue";
  return errors;
}

function sendAuthRequest(mode: "login" | "register", form: AuthFormState, interestPlan: string | null): Promise<MeOut> {
  if (mode === "login") return apiPost<MeOut>("/auth/login", { email: form.email.trim(), password: form.password });
  const body: RegisterIn = {
    business_name: form.business.trim(),
    owner_name: form.owner.trim(),
    email: form.email.trim(),
    business_type: form.type,
    gstin: form.gstin.trim() ? form.gstin.trim().toUpperCase() : null,
    password: form.password,
    // The trial plan starts its free trial; anything else starts on Free (a plan picked on the pricing page is kept as interest).
    plan: (form.plan !== "free" ? form.plan : interestPlan ?? "free") as RegisterIn["plan"],
    accept_terms: form.terms,
  };
  return apiPost<MeOut>("/auth/register", body);
}

function SidePanel({ mode }: { mode: "login" | "register" }) {
  const copy = authCopy[mode];
  return (
    <div className="relative hidden overflow-hidden border-r border-neutral-800 bg-sidebar lg:flex lg:flex-col lg:justify-between lg:p-12">
      <div className="grid-bg absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_80%_70%_at_30%_30%,black,transparent)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_20%_10%,rgba(61,219,170,0.12),transparent_60%),radial-gradient(ellipse_60%_50%_at_90%_90%,rgba(45,212,191,0.12),transparent_60%)]" />
      <div className="relative"><Logo /></div>
      <div className="relative">
        <p className="eyebrow mb-4">{copy.eyebrow}</p>
        <h2 className="max-w-md text-4xl font-semibold leading-tight tracking-tight text-white">
          {copy.heading}
        </h2>
        <div className="mt-8 flex flex-col gap-3">
          {agents.map((a, i) => (
            <motion.div
              key={a.key}
              initial={sidePanelItemEnter}
              animate={sidePanelItemVisible}
              transition={sidePanelItemTransition(i)}
              className="glass flex max-w-md items-center gap-3 rounded-xl p-3"
            >
              <AgentIcon agent={a.key} />
              <div>
                <p className="text-sm font-medium text-neutral-100">AI {a.name}</p>
                <p className="text-xs text-neutral-500">{a.skills.join(" · ")}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
      <p className="relative flex items-center gap-2 text-xs text-neutral-500"><ShieldCheck className="size-4 text-emerald-300" /> Passwords are hashed on the server. Each business only ever sees its own data.</p>
    </div>
  );
}

export default function Auth({ mode }: { mode: "login" | "register" }) {
  const status = usePlatformStatus().data;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const planKey = params.get("plan");
  const catalog = usePlans().data;
  const plan = catalog?.plans.find((p) => p.key === planKey);
  const requestedNext = params.get('next') ?? '';
  const next = requestedNext.startsWith('/join?token=') ? requestedNext : '/app/overview';
  const copy = authCopy[mode];

  const [f, setF] = useState({ ...EMPTY_AUTH_FORM, plan: planKey === "starter" ? "starter" : "free" });
  const [step, setStep] = useState<1 | 2>(1);
  // While the visitor types: get the security token and the dashboard's code, so signing in goes straight in.
  useEffect(() => {
    warmCsrf();
    preloadPages(["appShell", "overview"]);
  }, []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const qc = useQueryClient();
  const me = useMe();
  const auth = useMutation({
    mutationFn: () => sendAuthRequest(mode, f, planKey),
    onSuccess: (data) => {
      beginSession();
      qc.setQueryData(ME_KEY, data);
      toast.success(mode === "login" ? `Welcome back, ${data.user.name.split(" ")[0]}` : `${data.organization.name} is ready`, {
        description: mode === "login" ? undefined : "Your account is created. Start by adding your first customer.",
      });
      navigate(next, { replace: true });
    },
  });
  // Changing a field clears its error at once, so a fixed field stops looking wrong.
  const set = (k: keyof typeof f) => (v: string | boolean) => {
    setF((s) => ({ ...s, [k]: v }));
    setErrors((e) => (k in e ? Object.fromEntries(Object.entries(e).filter(([key]) => key !== k)) : e));
  };

  const onSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    const e = validateAuthForm(mode, f, step);
    setErrors(e);
    if (Object.keys(e).length) return;
    if (mode === "register" && step === 1) {
      setStep(2);
      window.scrollTo({ top: 0 });
      return;
    }
    auth.mutate();
  };

  if (me.data) return <Navigate to={next} replace />;

  if (mode === "register") {
    const stepLabel = step === 1 ? "Your business" : "Your login";
    return (
      <div className="min-h-screen bg-app">
        <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-5 sm:px-8">
          <Logo />
          <StepProgress step={step} total={2} label={stepLabel} className="hidden md:flex" />
          <Link to="/" data-testid="auth-back-home" className="text-xs text-neutral-400 hover:text-neutral-200">Back to home</Link>
        </header>
        <main className="page-enter mx-auto grid max-w-6xl gap-10 px-5 pb-16 pt-4 sm:px-8 lg:grid-cols-[1.12fr_0.88fr] lg:gap-14 lg:pt-10">
          <div className="min-w-0">
            <StepProgress step={step} total={2} label={stepLabel} className="mb-6 md:hidden" />
            <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl" data-testid="auth-title">{step === 1 ? "Set up your business" : "Create your login"}</h1>
            <p className="mt-2 text-sm text-neutral-400">
              {step === 1 ? "Takes under a minute. You can change all of this later in Settings. " : `You'll sign in with this to manage ${f.business.trim() || "your business"}.`}
              {step === 1 && <>{copy.prompt}<Link to={`/login${requestedNext ? `?next=${encodeURIComponent(next)}` : ""}`} data-testid="auth-switch-link" className="text-mint-400 hover:text-mint-300">{copy.switchLabel}</Link></>}
            </p>
            {status?.signups_open === false && (
              <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-100" data-testid="signups-paused">New sign-ups are paused for a short while. If a team invited you, you can still create your account with the invited email.</p>
            )}
            <RegisterForm form={f} errors={errors} set={set} onSubmit={onSubmit} pending={auth.isPending} serverError={auth.isError ? errorMessage(auth.error) : null}
              step={step} onBack={() => { setStep(1); setErrors({}); }} catalog={catalog} interestPlan={plan} />
          </div>
          <div className="lg:sticky lg:top-8 lg:self-start">
            <SignupSummary form={f} catalog={catalog} />
          </div>
        </main>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
    <div className="grid min-h-screen bg-app lg:grid-cols-[1fr_1.05fr]">
      <SidePanel mode={mode} />
      <div className="flex flex-col px-5 py-8 sm:px-10 lg:px-16">
        <div className="flex items-center justify-between">
          <div className="lg:hidden"><Logo /></div>
          <Link to="/" data-testid="auth-back-home" className="ml-auto text-xs text-neutral-400 hover:text-neutral-200">Back to home</Link>
        </div>
        <motion.div initial={pageEnter} animate={pageVisible} transition={pageTransition} className="mx-auto my-auto w-full max-w-md py-10">
          <h1 className="text-3xl font-semibold tracking-tight text-white" data-testid="auth-title">{copy.title}</h1>
          <p className="mt-2 text-sm text-neutral-400">
            {copy.prompt}
            <Link to={`${mode === 'login' ? '/register' : '/login'}${requestedNext ? `?next=${encodeURIComponent(next)}` : ''}`} data-testid="auth-switch-link" className="text-mint-400 hover:text-mint-300">
              {copy.switchLabel}
            </Link>
          </p>
          <LoginForm form={f} errors={errors} set={set} onSubmit={onSubmit} pending={auth.isPending} serverError={auth.isError ? errorMessage(auth.error) : null} />
        </motion.div>
      </div>
    </div>
    </MotionConfig>
  );
}
