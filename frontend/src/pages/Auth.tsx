import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MotionConfig, motion } from "motion/react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { AgentIcon, Logo } from "@/components/common";
import { EMPTY_AUTH_FORM, LoginForm, RegisterForm, SignupSummary, TwoStepLoginForm } from "@/components/auth/AuthForms";
import { BotCheck } from "@/components/auth/BotCheck";
import { PasskeySignIn } from "@/components/auth/PasskeySignIn";
import { StepProgress } from "@/components/flow";
import { usePlatformStatus } from "@/lib/platform";
import type { AuthFormState } from "@/components/auth/AuthForms";
import { agents } from "@/lib/agents";
import { usePlans } from "@/lib/billing";
import { EMAIL_REGEX, GSTIN_REGEX, passwordStrength } from "@/lib/format";
import { apiPost, warmCsrf } from "@/lib/api";
import { preloadPages } from "@/lib/pages";
import { ME_KEY, errorMessage, isMfaChallenge, useMe } from "@/lib/auth";
import type { LoginOut, MeOut, MfaCodeIn, RegisterIn } from "@/lib/auth";
import { beginSession } from "@/lib/session";
import { currentLanguage, msg, t, useT } from "@/lib/i18n";
import { LanguageMenu } from "@/components/LanguageMenu";
import { useDocumentLanguage } from "@/lib/language";

const pageEnter = { opacity: 0, y: 12 };
const pageVisible = { opacity: 1, y: 0 };
const pageTransition = { duration: 0.35 };
const sidePanelItemEnter = { opacity: 0, x: -12 };
const sidePanelItemVisible = { opacity: 1, x: 0 };
const sidePanelItemTransition = (index: number) => ({ delay: 0.1 + index * 0.07, duration: 0.35 });

// English text; translated where it's shown.
const authCopy = {
  login: { eyebrow: msg("Welcome back"), heading: msg("Your dashboard is waiting."), title: msg("Log in"), prompt: msg("New to MAXIMUMOS?"), switchLabel: msg("Create a free account") },
  register: { eyebrow: msg("Hire your AI workforce"), heading: msg("One business. A smarter foundation."), title: msg("Create your account"), prompt: msg("Already have an account?"), switchLabel: msg("Log in") },
} as const;

/** Login checks, or the checks for one sign-up step (1: the business, 2: the login). */
function validateAuthForm(mode: "login" | "register", form: AuthFormState, step: 1 | 2 = 2): Record<string, string> {
  const errors: Record<string, string> = {};
  if (mode === "register" && step === 1) {
    if (form.business.trim().length < 2) errors.business = t("Business name is required");
    if (!form.type) errors.type = t("Choose your business type");
    if (form.gstin && !GSTIN_REGEX.test(form.gstin.trim().toUpperCase())) errors.gstin = t("GSTIN format looks wrong (e.g. 29ABCPN1234F1Z5)");
    return errors;
  }
  if (!EMAIL_REGEX.test(form.email.trim())) errors.email = t("Enter a valid email address");
  if (mode === "login") {
    if (!form.password) errors.password = t("Enter your password");
    return errors;
  }
  if (form.owner.trim().length < 2) errors.owner = t("Your name is required");
  if (passwordStrength(form.password) < 3) errors.password = t("Use 8+ characters with upper & lower case and a number");
  if (form.confirm !== form.password) errors.confirm = t("Passwords do not match");
  if (!form.terms) errors.terms = t("Please accept the terms to continue");
  return errors;
}

function sendAuthRequest(mode: "login" | "register", form: AuthFormState, interestPlan: string | null, captcha: string): Promise<LoginOut> {
  if (mode === "login") return apiPost<LoginOut>("/auth/login", { email: form.email.trim(), password: form.password });
  const body: RegisterIn = {
    business_name: form.business.trim(),
    owner_name: form.owner.trim(),
    email: form.email.trim(),
    business_type: form.type,
    gstin: form.gstin.trim() ? form.gstin.trim().toUpperCase() : null,
    password: form.password,
    // Every new business starts the 14-day Starter trial (then Free); a plan picked on the pricing page is sent along for the record.
    plan: (["free", "starter", "professional", "business"].includes(interestPlan ?? "") ? interestPlan : "starter") as RegisterIn["plan"],
    accept_terms: form.terms,
    language: currentLanguage(), // the language on screen becomes the account's language
    ...(captcha ? { captcha } : {}),
  };
  return apiPost<MeOut>("/auth/register", body);
}

function SidePanel({ mode }: { mode: "login" | "register" }) {
  const { t } = useT();
  const copy = authCopy[mode];
  return (
    <div className="relative hidden overflow-hidden border-r border-neutral-200 bg-sidebar lg:flex lg:flex-col lg:justify-between lg:p-12">
      <div className="grid-bg absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_80%_70%_at_30%_30%,black,transparent)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_20%_10%,rgba(12,150,156,0.06),transparent_60%),radial-gradient(ellipse_60%_50%_at_90%_90%,rgba(12,150,156,0.048),transparent_60%)]" />
      <div className="relative"><Logo /></div>
      <div className="relative">
        <p className="eyebrow mb-4">{t(copy.eyebrow)}</p>
        <h2 className="max-w-md text-4xl font-semibold leading-tight tracking-tight text-neutral-900">
          {t(copy.heading)}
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
                <p className="text-sm font-medium text-neutral-900">AI {t(a.name)}</p>
                <p className="text-xs text-neutral-500">{a.skills.map((skill) => t(skill)).join(" · ")}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
      <p className="relative flex items-center gap-2 text-xs text-neutral-500"><ShieldCheck className="size-4 text-emerald-700" /> {t("Passwords are hashed on the server. Each business only ever sees its own data.")}</p>
    </div>
  );
}

export default function Auth({ mode }: { mode: "login" | "register" }) {
  const { t } = useT();
  useDocumentLanguage();
  const status = usePlatformStatus().data;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const planKey = params.get("plan");
  const catalog = usePlans().data;
  const plan = catalog?.plans.find((p) => p.key === planKey);
  const requestedNext = params.get('next') ?? '';
  const next = requestedNext.startsWith('/join?token=') ? requestedNext : '/app/overview';
  const copy = authCopy[mode];

  const [f, setF] = useState(EMPTY_AUTH_FORM);
  const [step, setStep] = useState<1 | 2>(1);
  // Sign-up bot check: a single-use token, so a refused sign-up asks Cloudflare for a new one (round + 1).
  const botKey = mode === "register" ? status?.turnstile_site_key ?? "" : "";
  const [captcha, setCaptcha] = useState("");
  const [captchaRound, setCaptchaRound] = useState(0);
  // While the visitor types: get the security token and the dashboard's code, so signing in goes straight in.
  useEffect(() => {
    warmCsrf();
    preloadPages(["appShell", "overview"]);
  }, []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const qc = useQueryClient();
  const me = useMe();
  // Two-step sign-in: the password was right and the account asks for an authenticator code next.
  const [twoStep, setTwoStep] = useState(false);
  const finish = (data: MeOut) => {
    beginSession();
    qc.setQueryData(ME_KEY, data);
    toast.success(mode === "login" ? t("Welcome back, {name}", { name: data.user.name.split(" ")[0] }) : t("{business} is ready", { business: data.organization.name }), {
      description: mode === "login" ? undefined : t("Your account is created. Start by adding your first customer."),
    });
    navigate(next, { replace: true });
  };
  const auth = useMutation({
    mutationFn: () => sendAuthRequest(mode, f, planKey, captcha),
    onSuccess: (data) => (isMfaChallenge(data) ? setTwoStep(true) : finish(data)),
    onError: () => { if (botKey) setCaptchaRound((r) => r + 1); },
  });
  const verify = useMutation({ mutationFn: (body: MfaCodeIn) => apiPost<MeOut>("/auth/login/mfa", body), onSuccess: finish });
  const backToPassword = () => { setTwoStep(false); verify.reset(); auth.reset(); setF((s) => ({ ...s, password: "" })); };
  // Changing a field clears its error at once, so a fixed field stops looking wrong.
  const set = (k: keyof typeof f) => (v: string | boolean) => {
    setF((s) => ({ ...s, [k]: v }));
    setErrors((e) => (k in e ? Object.fromEntries(Object.entries(e).filter(([key]) => key !== k)) : e));
  };

  const onSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    const e = validateAuthForm(mode, f, step);
    if (botKey && mode === "register" && step === 2 && !captcha && !Object.keys(e).length) e.captcha = t("The security check is still running. Please wait a moment and try again.");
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
    const stepLabel = step === 1 ? t("Your business") : t("Your login");
    return (
      <div className="min-h-screen bg-app">
        <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-5 sm:px-8">
          <Logo />
          <StepProgress step={step} total={2} label={stepLabel} className="hidden md:flex" />
          <div className="flex items-center gap-3">
            <LanguageMenu />
            <Link to="/" data-testid="auth-back-home" className="hidden text-xs text-neutral-600 hover:text-neutral-800 sm:inline">{t("Back to home")}</Link>
          </div>
        </header>
        <main className="page-enter mx-auto grid max-w-6xl gap-10 px-5 pb-16 pt-4 sm:px-8 lg:grid-cols-[1.12fr_0.88fr] lg:gap-14 lg:pt-10">
          <div className="min-w-0">
            <StepProgress step={step} total={2} label={stepLabel} className="mb-6 md:hidden" />
            <h1 className="text-3xl font-semibold tracking-tight text-neutral-900 sm:text-4xl" data-testid="auth-title">{step === 1 ? t("Set up your business") : t("Create your login")}</h1>
            <p className="mt-2 text-sm text-neutral-600">
              {step === 1 ? `${t("Takes under a minute. You can change all of this later in Settings.")} ` : f.business.trim() ? t("You'll sign in with this to manage {business}.", { business: f.business.trim() }) : t("You'll sign in with this to manage your business.")}
              {step === 1 && <>{t(copy.prompt)} <Link to={`/login${requestedNext ? `?next=${encodeURIComponent(next)}` : ""}`} data-testid="auth-switch-link" className="text-brand-600 hover:text-brand-700">{t(copy.switchLabel)}</Link></>}
            </p>
            {status?.signups_open === false && (
              <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-900" data-testid="signups-paused">{t("New sign-ups are paused for a short while. If a team invited you, you can still create your account with the invited email.")}</p>
            )}
            <RegisterForm form={f} errors={errors} set={set} onSubmit={onSubmit} pending={auth.isPending} serverError={auth.isError ? errorMessage(auth.error) : null}
              step={step} onBack={() => { setStep(1); setErrors({}); }} catalog={catalog} interestPlan={plan}
              botCheck={botKey ? <BotCheck siteKey={botKey} round={captchaRound} onToken={(token) => { setCaptcha(token); if (token) setErrors((er) => (er.captcha ? Object.fromEntries(Object.entries(er).filter(([k]) => k !== "captcha")) : er)); }} /> : undefined} />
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
        <div className="flex items-center justify-between gap-3">
          <div className="lg:hidden"><Logo /></div>
          <div className="ml-auto flex items-center gap-3">
            <LanguageMenu />
            <Link to="/" data-testid="auth-back-home" className="hidden text-xs text-neutral-600 hover:text-neutral-800 sm:inline">{t("Back to home")}</Link>
          </div>
        </div>
        <motion.div initial={pageEnter} animate={pageVisible} transition={pageTransition} className="mx-auto my-auto w-full max-w-md py-10">
          {twoStep ? (
            <>
              <h1 className="text-3xl font-semibold tracking-tight text-neutral-900" data-testid="auth-title">{t("Two-step sign-in")}</h1>
              <p className="mt-2 text-sm text-neutral-600">{t("Open your authenticator app and enter the 6-digit code for MAXIMUMOS.")}</p>
              <TwoStepLoginForm onSubmit={(body) => verify.mutate(body)} pending={verify.isPending} serverError={verify.isError ? errorMessage(verify.error) : null} onBack={backToPassword} />
            </>
          ) : (
            <>
              <h1 className="text-3xl font-semibold tracking-tight text-neutral-900" data-testid="auth-title">{t(copy.title)}</h1>
              <p className="mt-2 text-sm text-neutral-600">
                {t(copy.prompt)}{" "}
                <Link to={`${mode === 'login' ? '/register' : '/login'}${requestedNext ? `?next=${encodeURIComponent(next)}` : ''}`} data-testid="auth-switch-link" className="text-brand-600 hover:text-brand-700">
                  {t(copy.switchLabel)}
                </Link>
              </p>
              <LoginForm form={f} errors={errors} set={set} onSubmit={onSubmit} pending={auth.isPending} serverError={auth.isError ? errorMessage(auth.error) : null} />
              <PasskeySignIn onSignedIn={finish} />
            </>
          )}
        </motion.div>
      </div>
    </div>
    </MotionConfig>
  );
}
