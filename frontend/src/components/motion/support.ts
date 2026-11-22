// When the app's 3D moments may load. Nothing here imports three.js: the scenes themselves load on demand.
import { canPrefetch } from "@/lib/pages";

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** Not for people who ask their device for less motion, nor on Data Saver or 2G (three.js is a large download). */
export const motionAllowed = () => !prefersReducedMotion() && canPrefetch();

/** Lime Night's motion rule (22 Nov 2026): 3D lives on the landing page only, never inside the signed-in app. The
 *  app's scenes (the plan card, the payment moment, the turning sales chart) stay in the code but don't start there;
 *  the plan's details written out below the card, the usual "Payment recorded" toast and the flat chart take over. */
export const inSignedInApp = () => typeof window !== "undefined" && /^\/(app|admin)(\/|$)/.test(window.location.pathname);
export const sceneAllowedHere = () => motionAllowed() && !inSignedInApp();

/** Runs `fn` once the page has finished loading and the browser is idle. Returns a cancel function. */
export function afterLoadIdle(fn: () => void, timeout = 2000): () => void {
  let cancelled = false, idle = 0, timer = 0;
  const go = () => { if (!cancelled) fn(); };
  const schedule = () => {
    if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(go, { timeout });
    else timer = window.setTimeout(go, 300);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
  return () => {
    cancelled = true;
    window.removeEventListener("load", schedule);
    if (idle) window.cancelIdleCallback?.(idle);
    window.clearTimeout(timer);
  };
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";
/** A scene that failed for a real reason (no WebGL, lost context) rather than because its screen closed. */
export const sceneFailed = (error: unknown) => !isAbort(error);
