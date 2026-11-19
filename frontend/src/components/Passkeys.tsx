import { useState } from "react";
import type { FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FingerprintPattern, KeyRound, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/common";
import { Field, inputCls } from "@/components/fields";
import { errorMessage } from "@/lib/auth";
import { PASSKEYS_KEY, addPasskey, addProblem, listPasskeys, passkeysSupported, removePasskey } from "@/lib/passkeys";
import type { PasskeyOut } from "@/lib/passkeys";
import { cn } from "@/lib/utils";

/** Settings → Security: the person's passkeys, adding one and removing one (backend/lib/passkeys.py). */
const MAX_PASSKEYS = 10;
type Step = { kind: "idle" } | { kind: "add" } | { kind: "remove"; passkey: PasskeyOut };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export function Passkeys() {
  const qc = useQueryClient();
  const supported = passkeysSupported();
  const { data, isPending, error } = useQuery({ queryKey: PASSKEYS_KEY, queryFn: listPasskeys });
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const passkeys = data ?? [];
  const saved = (next: PasskeyOut[], message: string) => {
    qc.setQueryData(PASSKEYS_KEY, next);
    void qc.invalidateQueries({ queryKey: ["auth", "activity"] }); // "Recent activity" below shows the change at once
    setStep({ kind: "idle" });
    toast.success(message);
  };

  return (
    <Panel testId="security-passkeys" className="mt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-mint-500/30 bg-mint-500/10"><FingerprintPattern className="size-4 text-mint-300" /></span>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-neutral-100">Passkeys</h3>
            <p className="mt-0.5 max-w-2xl text-sm text-neutral-400">
              Sign in with your fingerprint, face or screen lock instead of typing your password. A passkey only works on the real MAXIMUMOS website, so a fake look-alike page can't trick you into using it.
            </p>
          </div>
        </div>
        {data && (passkeys.length
          ? <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10.5px] text-emerald-300" data-testid="passkeys-count">{passkeys.length} saved</span>
          : <span className="rounded-full border border-neutral-700 px-2 py-0.5 font-mono text-[10.5px] text-neutral-400" data-testid="passkeys-count">None yet</span>)}
      </div>

      <div className="mt-4 border-t border-neutral-800/80 pt-4">
        {error && <p role="alert" className="text-sm text-red-300">{errorMessage(error)}</p>}
        {isPending && <p className="text-sm text-neutral-500">Loading…</p>}
        {passkeys.length > 0 && (
          <ul className="mb-4 divide-y divide-neutral-800/80 rounded-xl border border-neutral-800" data-testid="passkeys-list">
            {passkeys.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-3" data-testid="passkey-row">
                <KeyRound className="size-5 shrink-0 text-neutral-400" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm text-neutral-100">
                    {p.name}
                    <span className="rounded-full border border-neutral-700 px-2 py-0.5 text-[10.5px] text-neutral-400"
                      title={p.synced ? "Kept in your Google, Apple or password-manager account, so your other devices can use it too." : "Stays on this one device or security key."}>
                      {p.synced ? "Synced" : "This device only"}
                    </span>
                  </p>
                  <p className="text-xs text-neutral-500">
                    Added {day(p.created_at)}{p.device && p.device !== p.name ? ` from ${p.device}` : ""} · {p.last_used_at ? `Last used ${day(p.last_used_at)}` : "Not used yet"}
                  </p>
                </div>
                {step.kind === "idle" && (
                  <Button variant="ghost" size="sm" className="shrink-0 text-neutral-300" onClick={() => setStep({ kind: "remove", passkey: p })} data-testid="passkey-remove">Remove</Button>
                )}
              </li>
            ))}
          </ul>
        )}

        {data && step.kind === "idle" && (supported ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-xl text-sm text-neutral-400">
              {passkeys.length
                ? "Signing in with a passkey skips the 6-digit code: it already checks both your device and you."
                : "Add one on each phone or computer you use. Your password keeps working too."}
            </p>
            <Button size="sm" className="gap-1.5 bg-mint-400 text-canvas hover:bg-mint-300" disabled={passkeys.length >= MAX_PASSKEYS}
              onClick={() => setStep({ kind: "add" })} data-testid="passkey-add">
              <Plus className="size-3.5" /> Add a passkey
            </Button>
            {passkeys.length >= MAX_PASSKEYS && <p className="w-full text-xs text-amber-300">You have {MAX_PASSKEYS} passkeys, the most an account can have. Remove one you no longer use to add another.</p>}
          </div>
        ) : (
          <p className="text-sm text-neutral-400" data-testid="passkeys-unsupported">This browser can't make passkeys. Try the latest Chrome, Edge, Safari or Firefox.</p>
        ))}

        {step.kind === "add" && (
          <PasswordStep
            testId="passkey-add-step"
            hint="To make sure it's you. Next, your device asks for your fingerprint, face or screen lock."
            label="Continue"
            run={(password) => addPasskey(password).then((row) => [...passkeys, row])}
            problem={addProblem}
            onDone={(next) => saved(next, "Passkey added. You can use it next time you sign in.")}
            onCancel={() => setStep({ kind: "idle" })}
          />
        )}
        {step.kind === "remove" && (
          <PasswordStep
            testId="passkey-remove-step"
            title={`Remove “${step.passkey.name}”?`}
            hint="It will stop working for MAXIMUMOS straight away. Your password and other passkeys keep working."
            label="Remove passkey"
            danger
            run={(password) => removePasskey(step.passkey.id, password)}
            problem={(e) => errorMessage(e)}
            onDone={(next) => saved(next, "Passkey removed")}
            onCancel={() => setStep({ kind: "idle" })}
          />
        )}
      </div>
    </Panel>
  );
}

function PasswordStep({ testId, title, hint, label, danger, run, problem, onDone, onCancel }: {
  testId: string; title?: string; hint: string; label: string; danger?: boolean;
  run: (password: string) => Promise<PasskeyOut[]>; problem: (e: unknown) => string; onDone: (next: PasskeyOut[]) => void; onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try { onDone(await run(password)); } catch (err) { setError(problem(err)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="grid max-w-sm gap-3" data-testid={testId}>
      {title && <p className="text-sm font-medium text-neutral-100">{title}</p>}
      <Field label="Your password" htmlFor={`${testId}-password`} error={error} hint={hint}>
        <input id={`${testId}-password`} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
          className={inputCls} autoFocus data-testid={`${testId}-password`} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy || !password} data-testid={`${testId}-submit`}
          className={cn("gap-1.5", danger ? "bg-red-500 text-white hover:bg-red-400" : "bg-mint-400 text-canvas hover:bg-mint-300")}>
          {busy && <Loader2 className="size-3.5 animate-spin" />} {label}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} data-testid={`${testId}-cancel`}>Cancel</Button>
      </div>
    </form>
  );
}
