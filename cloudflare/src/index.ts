/**
 * MAXIMUMOS on Cloudflare (ops/RUNBOOK.md → Cloudflare).
 *
 * - The website (frontend/dist) is served as static assets. Cloudflare answers those itself; this code
 *   doesn't run for them. Their security headers are in frontend/public/_headers.
 * - /api/* runs this code and goes to the backend: the Python server in a Cloudflare Container
 *   (backend/Dockerfile). If BACKEND_URL is set, it goes to the server at that address instead (local testing,
 *   or a backend hosted elsewhere).
 * - Every minute the cron trigger calls the backend so it never goes to sleep: its built-in scheduler sends the
 *   9 AM reminders, queued emails, billing follow-ups, alerts and backups.
 */
import { Container, getContainer } from "@cloudflare/containers";

export interface Env {
  ASSETS: Fetcher;
  BACKEND: DurableObjectNamespace<Backend>;
  BACKEND_URL?: string;
  PUBLIC_APP_URL?: string;
  [setting: string]: unknown;
}

// Used by this code only. Every other setting ("vars" in wrangler.jsonc, and the variables and secrets added in
// the Cloudflare dashboard) is handed to the backend as an environment variable.
const WORKER_ONLY = new Set(["ASSETS", "BACKEND", "BACKEND_URL"]);

export function backendSettings(env: Env): Record<string, string> {
  const settings: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (!WORKER_ONLY.has(name) && typeof value === "string") settings[name] = value;
  }
  return settings;
}

export class Backend extends Container<Env> {
  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env, {
      defaultPort: 8001,
      sleepAfter: "10m", // the every-minute cron call below keeps it from ever being idle that long
      enableInternet: true, // MongoDB Atlas, Razorpay, Resend, Gemini and the backup bucket
      envVars: backendSettings(env),
    });
  }
}

// One backend for everyone. Its scheduler claims each job in the database, so the brief overlap while a new
// version starts is harmless.
const backend = (env: Env) => getContainer(env.BACKEND, "main");

// Headers a visitor could send to pretend to be someone else, or that only make sense on the way in.
const DROP = ["x-forwarded-for", "x-real-ip", "forwarded", "x-forwarded-host", "x-forwarded-proto", "cf-container-target-port"];

/** The request as the backend should see it: the visitor's real address from Cloudflare, never one they sent. */
export function forBackend(request: Request, backendUrl?: string): Request {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  for (const name of DROP) headers.delete(name);
  const visitor = request.headers.get("cf-connecting-ip");
  if (visitor) headers.set("x-forwarded-for", visitor);
  headers.set("x-forwarded-proto", url.protocol.slice(0, -1));
  if (!backendUrl) return new Request(request, { headers, redirect: "manual" });
  headers.delete("host"); // the other server's own address is used
  return new Request(new URL(url.pathname + url.search, backendUrl), new Request(request, { headers, redirect: "manual" }));
}

export function isApi(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

export default {
  async fetch(request, env): Promise<Response> {
    if (isApi(new URL(request.url).pathname)) {
      return env.BACKEND_URL ? fetch(forBackend(request, env.BACKEND_URL)) : backend(env).fetch(forBackend(request));
    }
    return env.ASSETS.fetch(request); // not normally reached: wrangler.jsonc sends only /api here
  },

  async scheduled(_controller, env, ctx): Promise<void> {
    if (env.BACKEND_URL) return; // a server elsewhere runs all the time on its own
    // /api/health, not /health/ready: the launch checklist counts calls to /health/ready as an outside uptime monitor.
    const ping = new Request(new URL("/api/health", env.PUBLIC_APP_URL || "https://maximumos.site"));
    ctx.waitUntil(
      backend(env).fetch(ping).then(
        (res) => { if (!res.ok) console.error(`Backend wake-up answered ${res.status}`); },
        (err) => console.error("Backend wake-up failed", err),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
