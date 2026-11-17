/**
 * MAXIMUMOS on Cloudflare's free plan (ops/RUNBOOK.md → Cloudflare).
 *
 * - The website (frontend/dist) is served as static assets. Cloudflare answers those itself; this code
 *   doesn't run for them. Their security headers are in frontend/public/_headers.
 * - /api/* runs this code. With BACKEND_URL set it goes to the backend server at that address. Without it, the
 *   API answers "opening soon" (503), so the website can be live before the backend is. The two public answers the
 *   website's pages need (legal details, plan prices) then come from opening-soon.json: a copy of what the backend
 *   sends with production settings, made on 17 Nov 2026. It is used only while BACKEND_URL is unset.
 */
import OPENING_SOON_ANSWERS from "./opening-soon.json";

export interface Env {
  ASSETS: Fetcher;
  BACKEND_URL?: string;
}

// Headers a visitor could send to pretend to be someone else, or that only make sense on the way in.
const DROP = ["x-forwarded-for", "x-real-ip", "forwarded", "x-forwarded-host", "x-forwarded-proto"];

/** The request as the backend should see it: the visitor's real address from Cloudflare, never one they sent. */
export function forBackend(request: Request, backendUrl: string): Request {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  for (const name of DROP) headers.delete(name);
  const visitor = request.headers.get("cf-connecting-ip");
  if (visitor) headers.set("x-forwarded-for", visitor);
  headers.set("x-forwarded-proto", url.protocol.slice(0, -1));
  headers.delete("host"); // the backend server's own address is used
  return new Request(new URL(url.pathname + url.search, backendUrl), new Request(request, { headers, redirect: "manual" }));
}

export function isApi(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

const OPENING_SOON = JSON.stringify({ detail: "Sign-up and sign-in open soon. Please check back in a little while." });

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (isApi(pathname)) {
      if (!env.BACKEND_URL) {
        const answer = (OPENING_SOON_ANSWERS as Record<string, unknown>)[pathname];
        if (answer && request.method === "GET") {
          return Response.json(answer, { headers: { "cache-control": "no-store" } });
        }
        return new Response(OPENING_SOON, {
          status: 503,
          headers: { "content-type": "application/json", "cache-control": "no-store", "retry-after": "3600" },
        });
      }
      return fetch(forBackend(request, env.BACKEND_URL));
    }
    return env.ASSETS.fetch(request); // not normally reached: wrangler.jsonc sends only /api here
  },
} satisfies ExportedHandler<Env>;
