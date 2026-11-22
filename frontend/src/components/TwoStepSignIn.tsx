import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { Check, Copy, Download, Loader2, ShieldCheck, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/common";
import { Field, inputCls } from "@/components/fields";
import { apiGet, apiPost } from "@/lib/api";
import { MFA_KEY, errorMessage } from "@/lib/auth";
import type { MfaCodeIn, MfaCodesOut, MfaSetupOut, MfaStatusOut } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Settings → Security: turn two-step sign-in on or off, and make new recovery codes (backend/lib/user_mfa.py). */
type Step =
  | { kind: "idle" }
  | { kind: "password" }
  | { kind: "scan"; setup: MfaSetupOut }
  | { kind: "codes"; codes: string[] }
  | { kind: "protected"; action: "disable" | "recovery-codes" };

const codeCls = cn(inputCls, "text-center tabular-nums text-lg tracking-[0.3em]");

export function TwoStepSignIn() {
  const qc = useQueryClient();
  const { data: status, isPending } = useQuery({ queryKey: MFA_KEY, queryFn: () => apiGet<MfaStatusOut>("/auth/mfa") });
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const done = (next: MfaStatusOut) => {
    qc.setQueryData(MFA_KEY, next);
    void qc.invalidateQueries({ queryKey: ["auth", "activity"] }); // "Recent activity" below lists the change straight away
  };

  return (
    <Panel testId="security-two-step">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-brand-500/30 bg-brand-500/10"><ShieldCheck className="size-4 text-brand-700" /></span>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-neutral-900">Two-step sign-in</h3>
            <p className="mt-0.5 max-w-2xl text-sm text-neutral-600">
              Each time you log in, MAXIMUMOS also asks for a 6-digit code from an authenticator app on your phone, so a stolen password alone can't open your business.
            </p>
          </div>
        </div>
        {status && (status.enabled
          ? <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 tabular-nums text-xs text-emerald-700" data-testid="two-step-status-on"><Check className="size-3" /> On</span>
          : <span className="rounded-full border border-neutral-300 px-2 py-0.5 tabular-nums text-xs text-neutral-600" data-testid="two-step-status-off">Off</span>)}
      </div>

      <div className="mt-4 border-t border-neutral-200/80 pt-4">
        {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
        {status && step.kind === "idle" && (status.enabled ? (
          <div className="flex flex-wrap items-center justify-between gap-3" data-testid="two-step-enabled">
            <div className="text-sm">
              <p className="text-neutral-800">On since {status.enabled_at ? formatDate(status.enabled_at) : "—"}</p>
              <p className={cn("mt-0.5 text-xs", status.recovery_codes_left <= 2 ? "text-amber-700" : "text-neutral-500")} data-testid="two-step-codes-left">
                {status.recovery_codes_left} of 8 recovery codes left{status.recovery_codes_left <= 2 ? ". Make new ones so you don't get locked out." : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setStep({ kind: "protected", action: "recovery-codes" })} data-testid="two-step-new-codes">New recovery codes</Button>
              <Button variant="outline" size="sm" className="border-red-500/40 text-red-800 hover:bg-red-500/10" onClick={() => setStep({ kind: "protected", action: "disable" })} data-testid="two-step-turn-off">Turn off</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-neutral-600">You'll need a free authenticator app: Google Authenticator, Microsoft Authenticator or Authy.</p>
            <Button size="sm" className="bg-brand-600 text-on-fill hover:bg-brand-700" onClick={() => setStep({ kind: "password" })} data-testid="two-step-turn-on">Turn on two-step sign-in</Button>
          </div>
        ))}
        {step.kind === "password" && <PasswordStep onCancel={() => setStep({ kind: "idle" })} onNext={(setup) => setStep({ kind: "scan", setup })} />}
        {step.kind === "scan" && <ScanStep setup={step.setup} onCancel={() => setStep({ kind: "idle" })} onDone={(out) => { done(out.status); setStep({ kind: "codes", codes: out.recovery_codes }); }} />}
        {step.kind === "codes" && <RecoveryCodes codes={step.codes} onDone={() => { setStep({ kind: "idle" }); toast.success("Two-step sign-in is ready"); }} />}
        {step.kind === "protected" && (
          <ProtectedStep action={step.action} onCancel={() => setStep({ kind: "idle" })}
            onDone={(out) => {
              if ("recovery_codes" in out) { done(out.status); setStep({ kind: "codes", codes: out.recovery_codes }); return; }
              done(out); setStep({ kind: "idle" }); toast.success("Two-step sign-in is off");
            }} />
        )}
      </div>
    </Panel>
  );
}

function useSubmit<T>(run: () => Promise<T>, onOk: (out: T) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try { onOk(await run()); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return { busy, error, submit };
}

function Actions({ busy, ready, label, onCancel, testId }: { busy: boolean; ready: boolean; label: string; onCancel: () => void; testId: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" size="sm" disabled={busy || !ready} className="gap-1.5 bg-brand-600 text-on-fill hover:bg-brand-700" data-testid={testId}>{busy && <Loader2 className="size-3.5 animate-spin" />} {label}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel} data-testid={`${testId}-cancel`}>Cancel</Button>
    </div>
  );
}

function PasswordStep({ onNext, onCancel }: { onNext: (setup: MfaSetupOut) => void; onCancel: () => void }) {
  const [password, setPassword] = useState("");
  const { busy, error, submit } = useSubmit(() => apiPost<MfaSetupOut>("/auth/mfa/setup", { password }), onNext);
  return (
    <form onSubmit={submit} className="grid max-w-sm gap-3" data-testid="two-step-password-step">
      <Field label="Your password" htmlFor="two-step-password" error={error} hint="To make sure it's you.">
        <input id="two-step-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoFocus data-testid="two-step-password" />
      </Field>
      <Actions busy={busy} ready={!!password} label="Continue" onCancel={onCancel} testId="two-step-password-continue" />
    </form>
  );
}

function ScanStep({ setup, onDone, onCancel }: { setup: MfaSetupOut; onDone: (out: MfaCodesOut) => void; onCancel: () => void }) {
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(setup.otpauth_uri, { margin: 1, width: 200, errorCorrectionLevel: "M" }).then((url) => live && setQr(url)).catch(() => live && setQr(""));
    return () => { live = false; };
  }, [setup.otpauth_uri]);
  const { busy, error, submit } = useSubmit(() => apiPost<MfaCodesOut>("/auth/mfa/enable", { code: code.replace(/\D/g, "") }), onDone);
  return (
    <form onSubmit={submit} className="grid gap-5 md:grid-cols-[auto_1fr] md:items-start" data-testid="two-step-scan-step">
      <div className="grid place-items-center gap-2">
        <div className="rounded-xl bg-white p-2" data-testid="two-step-qr">
          {qr ? <img src={qr} alt="QR code to scan with your authenticator app" className="size-[180px]" /> : <div className="grid size-[180px] place-items-center text-xs text-neutral-500">Loading QR…</div>}
        </div>
        <a href={setup.otpauth_uri} className="inline-flex items-center gap-1.5 text-xs text-brand-700 hover:text-brand-800 md:hidden" data-testid="two-step-open-app"><Smartphone className="size-3.5" /> On this phone? Open in authenticator app</a>
      </div>
      <div className="grid max-w-md gap-3">
        <ol className="grid list-decimal gap-1.5 pl-4 text-sm text-neutral-700">
          <li>Open your authenticator app and add an account (usually the + button).</li>
          <li>Scan this QR code. Can't scan? Type this key instead:
            <span className="mt-1 block select-all break-all rounded-lg border border-neutral-200 bg-sunken px-2.5 py-1.5 tabular-nums text-xs text-neutral-900" data-testid="two-step-secret">{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</span>
          </li>
          <li>Enter the 6-digit code the app shows for MAXIMUMOS.</li>
        </ol>
        <Field label="6-digit code" htmlFor="two-step-setup-code" error={error}>
          <input id="two-step-setup-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} placeholder="123 456" className={codeCls} data-testid="two-step-setup-code" />
        </Field>
        <Actions busy={busy} ready={code.replace(/\D/g, "").length === 6} label="Turn on" onCancel={onCancel} testId="two-step-enable" />
      </div>
    </form>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const text = `MAXIMUMOS recovery codes (each works once)\n\n${codes.join("\n")}\n`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "maximumos-recovery-codes.txt" });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="grid max-w-lg gap-3" data-testid="two-step-recovery-codes">
      <div>
        <p className="text-sm font-medium text-neutral-900">Save your recovery codes</p>
        <p className="mt-1 text-sm text-neutral-600">If you lose your phone, each code lets you log in once. They are shown only now. Keep them somewhere safe, like a password manager or a printed copy.</p>
      </div>
      <ul className="grid grid-cols-2 gap-2 rounded-xl border border-neutral-200 bg-sunken p-3 tabular-nums text-sm text-neutral-900">
        {codes.map((c) => <li key={c} data-testid="two-step-recovery-code">{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void navigator.clipboard?.writeText(text).then(() => toast.success("Recovery codes copied"))} data-testid="two-step-copy-codes"><Copy className="size-3.5" /> Copy</Button>
        <Button variant="outline" size="sm" className="gap-1.5" onClick={download} data-testid="two-step-download-codes"><Download className="size-3.5" /> Download</Button>
      </div>
      <label className="flex items-center gap-2 text-sm text-neutral-700"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-4 accent-brand-600" data-testid="two-step-codes-saved" /> I've saved these codes</label>
      <div><Button size="sm" disabled={!saved} className="bg-brand-600 text-on-fill hover:bg-brand-700" onClick={onDone} data-testid="two-step-codes-done">Done</Button></div>
    </div>
  );
}

function ProtectedStep({ action, onDone, onCancel }: { action: "disable" | "recovery-codes"; onDone: (out: MfaStatusOut | MfaCodesOut) => void; onCancel: () => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const body: MfaCodeIn & { password: string } = recovery ? { password, recovery_code: code.trim() } : { password, code: code.replace(/\D/g, "") };
  const { busy, error, submit } = useSubmit(() => apiPost<MfaStatusOut | MfaCodesOut>(`/auth/mfa/${action}`, body), onDone);
  const disable = action === "disable";
  return (
    <form onSubmit={submit} className="grid max-w-sm gap-3" data-testid={`two-step-${action}-step`}>
      <p className="text-sm text-neutral-700">{disable ? "Turning it off means only your password protects your account." : "Your current recovery codes will stop working."} Confirm it's you:</p>
      <Field label="Your password" htmlFor="two-step-confirm-password">
        <input id="two-step-confirm-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoFocus data-testid="two-step-confirm-password" />
      </Field>
      <Field label={recovery ? "Recovery code" : "6-digit code from your app"} htmlFor="two-step-confirm-code" error={error}>
        <input id="two-step-confirm-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode={recovery ? "text" : "numeric"} autoComplete="one-time-code" maxLength={recovery ? 24 : 8} placeholder={recovery ? "abcde-fghjk" : "123 456"} className={codeCls} data-testid="two-step-confirm-code" />
      </Field>
      <button type="button" onClick={() => { setRecovery((v) => !v); setCode(""); }} className="justify-self-start text-xs text-neutral-600 hover:text-brand-700" data-testid="two-step-confirm-use-recovery">
        {recovery ? "Use my authenticator app instead" : "Lost your phone? Use a recovery code"}
      </button>
      <Actions busy={busy} ready={!!password && !!code.trim()} label={disable ? "Turn off two-step sign-in" : "Make new codes"} onCancel={onCancel} testId={`two-step-${action}-confirm`} />
    </form>
  );
}
