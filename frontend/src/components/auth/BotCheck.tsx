import { useEffect, useRef } from "react";

// Cloudflare Turnstile on sign-up (backend/lib/turnstile.py). Shown only when the server has both keys; most people
// never see a puzzle: it checks quietly in the background and only asks for a click when something looks off.
// Its script loads only on the sign-up page, only when the check is on.

type Turnstile = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window { turnstile?: Turnstile }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile missing")));
    script.onerror = () => { loading = null; reject(new Error("Turnstile failed to load")); };
    document.head.appendChild(script);
  });
  return loading;
}

/** Calls onToken with a fresh single-use token ("" while there is none). Change `round` to get a new token. */
export function BotCheck({ siteKey, onToken, round }: { siteKey: string; onToken: (token: string) => void; round: number }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<string | null>(null);
  const tokenRef = useRef(onToken);
  useEffect(() => { tokenRef.current = onToken; }, [onToken]);

  useEffect(() => {
    let cancelled = false;
    loadTurnstile().then((turnstile) => {
      if (cancelled || !hostRef.current) return;
      widgetRef.current = turnstile.render(hostRef.current, {
        sitekey: siteKey,
        action: "signup",
        theme: "light",
        size: "flexible",
        appearance: "interaction-only",
        callback: (token: string) => tokenRef.current(token),
        "expired-callback": () => tokenRef.current(""),
        "error-callback": () => { tokenRef.current(""); return true; },
      });
    }).catch(() => tokenRef.current(""));
    return () => {
      cancelled = true;
      if (widgetRef.current && window.turnstile) window.turnstile.remove(widgetRef.current);
      widgetRef.current = null;
    };
  }, [siteKey]);

  useEffect(() => {
    if (round === 0 || !widgetRef.current || !window.turnstile) return;
    tokenRef.current("");
    window.turnstile.reset(widgetRef.current);
  }, [round]);

  return <div ref={hostRef} data-testid="register-bot-check" />;
}
