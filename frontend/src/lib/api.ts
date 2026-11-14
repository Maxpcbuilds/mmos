// Typed fetch layer over the FastAPI backend. Base is the relative "/api" prefix so the
// same code works in dev (Vite proxies /api → :8001) and behind a single origin in prod.
const BASE = "/api/v1";

// Fields are declared, not constructor parameter properties: tsconfig sets
// erasableSyntaxOnly, which rejects `constructor(readonly status: number)`.
export class ApiError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, body: unknown) {
    super(`request failed with ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

type JsonBody = unknown;

// The double-submit token for writes, fetched once and reused. Fetching it before every write cost a whole
// extra round trip per save. A token the server no longer accepts (new sign-in in another tab, secret
// rotation, an older session) is answered with a 403 *before* any work is done, so the request is simply
// retried once with a fresh token — no 403 loop, and nothing is ever applied twice.
let csrfToken: string | null = null;
let csrfLoading: Promise<string> | null = null;

function csrf(): Promise<string> {
  if (csrfToken) return Promise.resolve(csrfToken);
  csrfLoading ??= request<import('./auth').CsrfOut>('GET', '/auth/csrf')
    .then((r) => (csrfToken = r.token))
    .finally(() => { csrfLoading = null; });
  return csrfLoading;
}

/** Forget the cached token (the session changed) and fetch the new one in the background. */
export function refreshCsrf(): void {
  csrfToken = null;
  void csrf().catch(() => undefined);
}

/** Fetch the token early (e.g. when a form opens) so the first save doesn't wait for it. */
export function warmCsrf(): void {
  void csrf().catch(() => undefined);
}

const isCsrfRefusal = (status: number, body: unknown) =>
  status === 403 && typeof (body as { detail?: unknown } | null)?.detail === 'string' && /^Security token/.test((body as { detail: string }).detail);

async function request<T>(method: string, path: string, body?: JsonBody, retried = false): Promise<T> {
  const headers: Record<string, string> = body === undefined ? {} : { 'Content-Type': 'application/json' };
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (write) headers['X-CSRF-Token'] = await csrf();
  // Auth rides the httpOnly session cookie automatically — never add auth headers here.
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  // FastAPI reports request-validation failures as 422 with a {detail: [...]} body.
  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    if (write && !retried && isCsrfRefusal(res.status, errBody)) {
      csrfToken = null;
      return request<T>(method, path, body, true);
    }
    if (res.status === 401 && window.location.pathname.startsWith('/app')) window.location.replace('/login');
    if (res.status === 423) window.dispatchEvent(new Event('mx:suspended'));
    throw new ApiError(res.status, errBody);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// The response type is yours to declare: nothing infers across the Python boundary, so a
// TS interface here mirrors the endpoint's Pydantic model by hand — keep the two in sync.
export const apiGet = <T>(path: string) => request<T>("GET", path);
export const apiPost = <T>(path: string, body?: JsonBody) => request<T>("POST", path, body ?? null);
export const apiPut = <T>(path: string, body?: JsonBody) => request<T>("PUT", path, body ?? null);
export const apiPatch = <T>(path: string, body?: JsonBody) =>
  request<T>("PATCH", path, body ?? null);
export const apiDelete = <T>(path: string) => request<T>("DELETE", path);

/** Saves a file the API returns (session cookie, no token in the URL), e.g. data downloads. */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(`/api/v1${path}`, { credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
