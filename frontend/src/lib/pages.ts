// Every page except the landing page is its own download (App.tsx). These loaders are shared with App.tsx so
// the app can fetch a page's code before it is opened — on the sign-in screen, and in the background once the
// dashboard is idle — and moving between pages never waits for a download.
export const pages = {
  auth: () => import("@/pages/Auth"),
  appShell: () => import("@/components/AppShell"),
  overview: () => import("@/pages/app/Overview"),
  assistant: () => import("@/pages/app/Assistant"),
  customers: () => import("@/pages/app/Customers"),
  finance: () => import("@/pages/app/Finance"),
  analytics: () => import("@/pages/app/Analytics"),
  automations: () => import("@/pages/app/Automations"),
  reports: () => import("@/pages/app/Reports"),
  support: () => import("@/pages/app/Support"),
  settings: () => import("@/pages/app/Settings"),
};
export type PageKey = keyof typeof pages;

type Connection = { saveData?: boolean; effectiveType?: string };

/** Respect "Data saver" and very slow connections: those users download a page only when they open it. */
export function canPrefetch(): boolean {
  const connection = (navigator as Navigator & { connection?: Connection }).connection;
  return !(connection?.saveData || /2g$/.test(connection?.effectiveType ?? ""));
}

const quietly = (key: PageKey) => pages[key]().then(() => undefined, () => undefined);

/** Start downloading these pages now (the user is about to need them). */
export function preloadPages(keys: PageKey[]): void {
  if (canPrefetch()) keys.forEach((key) => void quietly(key));
}

/** Download these pages when the browser is idle: the likeliest first, then the rest. */
export function prefetchPages(first: PageKey[], rest: PageKey[] = []): void {
  if (!canPrefetch()) return;
  const run = () => void Promise.all(first.map(quietly)).then(() => Promise.all(rest.map(quietly)));
  // Safari has no requestIdleCallback: wait a moment instead.
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 1500);
}

/** The page that `pathname` opens inside the app (/app/finance → "finance"), if any. */
export function appPageFor(pathname: string): PageKey | null {
  const key = pathname.split("/")[2] || "overview";
  return pathname.startsWith("/app") && key in pages && key !== "auth" && key !== "appShell" ? (key as PageKey) : null;
}
