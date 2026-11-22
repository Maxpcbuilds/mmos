import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { Copy, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/auth";
import { ADMIN_KEY, adminPost } from "@/lib/admin";
import type { AdminLoginOut, AdminMfaOut } from "@/lib/admin";
import { BrandMark } from "@/components/common";

const inputCls = "h-10 w-full rounded-lg border border-neutral-300 bg-sunken px-3 text-sm text-neutral-900 outline-none placeholder:text-neutral-500 focus:border-amber-600/60";

export default function AdminLogin() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<AdminLoginOut | null>(null);
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [qr, setQr] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { document.title = "Admin console · MAXIMUMOS"; }, []);
  useEffect(() => {
    if (!step?.otpauth_uri) return;
    let live = true;
    QRCode.toDataURL(step.otpauth_uri, { margin: 1, width: 220, errorCorrectionLevel: "M" }).then((url) => live && setQr(url)).catch(() => live && setQr(""));
    return () => { live = false; };
  }, [step?.otpauth_uri]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try { await fn(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const signIn = (e: FormEvent) => { e.preventDefault(); void run(async () => { setStep(await adminPost<AdminLoginOut>("/auth/login", { email: email.trim(), password })); setCode(""); }); };
  const verify = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const out = await adminPost<AdminMfaOut>("/auth/mfa", useRecovery ? { recovery_code: code } : { code });
      qc.setQueryData([...ADMIN_KEY, "me"], out.admin);
      if (out.recovery_codes) setRecovery(out.recovery_codes);
      else navigate("/admin", { replace: true });
    });
  };

  return (
    <div className="grid min-h-screen place-items-center bg-app px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-sunken p-6 sm:p-8" data-testid="admin-login">
        <div className="flex items-center gap-2">
          <BrandMark tone="amber" className="size-9" />
          <div>
            <p className="font-heading text-sm font-semibold tracking-wide text-neutral-900">MAXIMUMOS</p>
            <p className="text-xs text-amber-700">Admin console</p>
          </div>
        </div>
        {params.get("expired") && !step && !recovery && <p className="mt-5 rounded-lg border border-neutral-300 bg-neutral-200/40 px-3 py-2 text-xs text-neutral-700" data-testid="admin-login-expired">Your admin session ended. Please sign in again.</p>}

        {recovery ? (
          <div className="mt-6" data-testid="admin-recovery-codes">
            <h1 className="flex items-center gap-2 text-lg font-semibold text-neutral-900"><ShieldCheck className="size-5 text-emerald-700" /> Save your recovery codes</h1>
            <p className="mt-2 text-sm text-neutral-600">If you lose your phone, each code lets you sign in once. They are shown only now — store them in a password manager or print them.</p>
            <ul className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-neutral-200 bg-canvas p-3 tabular-nums text-sm text-neutral-900">
              {recovery.map((c) => <li key={c} data-testid="admin-recovery-code">{c}</li>)}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void navigator.clipboard?.writeText(recovery.join("\n"))} data-testid="admin-recovery-copy"><Copy className="size-3.5" /> Copy</Button>
            </div>
            <label className="mt-4 flex items-center gap-2 text-sm text-neutral-700"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} data-testid="admin-recovery-saved" /> I've saved these codes</label>
            <Button disabled={!saved} onClick={() => navigate("/admin", { replace: true })} className="mt-4 w-full bg-amber-600 text-white hover:bg-amber-700" data-testid="admin-recovery-continue">Open the admin console</Button>
          </div>
        ) : !step ? (
          <form onSubmit={signIn} className="mt-6 grid gap-4">
            <h1 className="text-lg font-semibold text-neutral-900">Sign in</h1>
            <p className="-mt-2 text-xs text-neutral-600">For MAXIMUMOS staff only. Every action here is recorded.</p>
            <label className="text-xs text-neutral-600">Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={`${inputCls} mt-1`} data-testid="admin-email" /></label>
            <label className="text-xs text-neutral-600">Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${inputCls} mt-1`} data-testid="admin-password" /></label>
            {error && <p className="text-xs text-red-700" data-testid="admin-login-error" role="alert">{error}</p>}
            <Button type="submit" disabled={busy || !email || !password} className="bg-amber-600 text-white hover:bg-amber-700" data-testid="admin-login-submit">{busy && <Loader2 className="size-4 animate-spin" />} Continue</Button>
          </form>
        ) : (
          <form onSubmit={verify} className="mt-6 grid gap-4">
            {step.step === "enroll" ? (
              <>
                <h1 className="text-lg font-semibold text-neutral-900">Set up two-step sign-in</h1>
                <p className="-mt-2 text-sm text-neutral-600">Scan this with Google Authenticator, Microsoft Authenticator or Authy, then enter the 6-digit code it shows.</p>
                <div className="flex flex-col items-center gap-3 rounded-xl border border-neutral-200 bg-white p-3" data-testid="admin-enroll-qr">
                  {qr ? <img src={qr} alt="Authenticator QR code" className="size-[200px]" /> : <div className="grid size-[200px] place-items-center text-xs text-neutral-500">Loading QR…</div>}
                </div>
                <p className="text-center text-xs text-neutral-500">Can't scan? Enter this key: <span className="select-all break-all tabular-nums text-neutral-700" data-testid="admin-enroll-secret">{step.secret}</span></p>
              </>
            ) : (
              <>
                <h1 className="flex items-center gap-2 text-lg font-semibold text-neutral-900"><KeyRound className="size-5 text-amber-700" /> Two-step sign-in</h1>
                <p className="-mt-2 text-sm text-neutral-600">{useRecovery ? "Enter one of your recovery codes." : "Enter the 6-digit code from your authenticator app."}</p>
              </>
            )}
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode={useRecovery ? "text" : "numeric"} autoComplete="one-time-code" maxLength={useRecovery ? 20 : 8}
              placeholder={useRecovery ? "abcde-fghjk" : "123 456"} className={`${inputCls} text-center tabular-nums text-lg tracking-widest`} data-testid="admin-code" autoFocus />
            {error && <p className="text-xs text-red-700" data-testid="admin-code-error" role="alert">{error}</p>}
            <Button type="submit" disabled={busy || code.trim().length < 6} className="bg-amber-600 text-white hover:bg-amber-700" data-testid="admin-code-submit">{busy && <Loader2 className="size-4 animate-spin" />} Verify</Button>
            {step.step === "verify" && (
              <button type="button" onClick={() => { setUseRecovery((v) => !v); setCode(""); setError(""); }} className="text-xs text-neutral-600 hover:text-neutral-800" data-testid="admin-use-recovery">
                {useRecovery ? "Use my authenticator app instead" : "Lost your phone? Use a recovery code"}
              </button>
            )}
            <button type="button" onClick={() => { setStep(null); setCode(""); setError(""); }} className="text-xs text-neutral-500 hover:text-neutral-700">Start again</button>
          </form>
        )}
      </div>
    </div>
  );
}
