import { useEffect, useRef, useState } from "react";
import { FingerprintPattern } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/auth/AuthForms";
import { ApiError } from "@/lib/api";
import type { MeOut } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { autofillAvailable, passkeysSupported, signInProblem, signInWithPasskey } from "@/lib/passkeys";

/**
 * The sign-in page's passkey option (backend/lib/passkeys.py): a button, plus passkey autofill, where the browser offers
 * saved passkeys as soon as the email box is tapped. Only one passkey request can be open, so the button stops the
 * waiting autofill request first.
 */
export function PasskeySignIn({ onSignedIn }: { onSignedIn: (me: MeOut) => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const autofill = useRef<AbortController | null>(null);
  const signedIn = useRef(onSignedIn);
  const supported = passkeysSupported();

  useEffect(() => {
    signedIn.current = onSignedIn;
  }, [onSignedIn]);

  useEffect(() => {
    if (!supported) return;
    const controller = new AbortController();
    autofill.current = controller;
    void (async () => {
      if (!(await autofillAvailable()) || controller.signal.aborted) return;
      try {
        signedIn.current(await signInWithPasskey({ signal: controller.signal, autofill: true }));
      } catch (e) {
        // Only a passkey the person picked and the server then refused is worth saying, not an abort or an unavailable autofill.
        if (!controller.signal.aborted && e instanceof ApiError) setError(signInProblem(e));
      }
    })();
    return () => controller.abort();
  }, [supported]);

  if (!supported) return null;

  const start = async () => {
    autofill.current?.abort();
    setBusy(true);
    setError("");
    try {
      onSignedIn(await signInWithPasskey());
    } catch (e) {
      setError(signInProblem(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-5 flex flex-col gap-3" data-testid="passkey-sign-in">
      <div className="flex items-center gap-3 text-[13px] text-neutral-500" aria-hidden="true">
        <span className="h-px flex-1 bg-neutral-200" />
        {t("or")}
        <span className="h-px flex-1 bg-neutral-200" />
      </div>
      <Button type="button" variant="outline" className="h-[52px] gap-2.5 rounded-xl text-base font-semibold" disabled={busy} onClick={() => void start()} data-testid="passkey-sign-in-button">
        <FingerprintPattern className="size-[19px]" /> {busy ? t("Checking your passkey…") : t("Log in with a passkey")}
      </Button>
      <p className="text-center text-[13px] text-neutral-500">{t("Use your fingerprint, face or screen lock. No password needed.")}</p>
      {error && <FormError message={error} testId="passkey-error" />}
    </div>
  );
}
