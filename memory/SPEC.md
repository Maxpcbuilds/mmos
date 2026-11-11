# MAXIMUMOS — Living Spec (Phase 3)

"Your Business. Your AI Workforce." AI business-management SaaS for Indian small businesses.
Full architecture: `frontend/src/content/blueprint.md` (Blueprint Rev 3.1), rendered read-only at `/blueprint`.

## Status by phase
- Phase 1 (Built): landing, design system, 8 dashboard sections, /blueprint.
- Phase 2 (Built): real email+password accounts, replica-set MongoDB transactions,
  strict per-business data isolation, multi-business membership, Owner/Admin/Staff/Accountant RBAC, audit log,
  email verification + password reset + team invitations via Emergent-managed email (Resend).
- Phase 3 (Built): Customers CRUD, lead/retainer/project/inactive segmentation, search, follow-up dates, and customer activity notes.
- Phase 4 (Built): tenant-scoped, server-numbered invoices with integer-paise GST calculations, send/payment state changes, expense records and cash/GST summaries. Statutory reporting, PDF/email delivery, e-invoicing and payment-gateway reconciliation remain future work.
- Still SAMPLE data (labelled): Overview KPIs/chart/AI recs/recent invoices, AI Assistant, Sales Analytics,
  Automations, Reports, Settings → billing/notifications. Topbar badge `sample-sections-badge`.

## Auth
- Canonical endpoints are under `/api/v1`; compatibility aliases remain under `/api` with the same protections.
- `POST /api/v1/auth/register` atomically creates an organization, owner user, membership, Free subscription and revocable server-side session. The browser receives only an opaque httpOnly Secure SameSite=Lax cookie (`mx_session`, 7 days), plus a signed CSRF cookie. Verification email fires in the background.
- `POST /api/v1/auth/login` (5 failures / 15 min per email + client IP → 429, plus an IP-wide request throttle) obtains a stable forwarded client address only when the direct `request.client.host` is a private/loopback application proxy; untrusted callers cannot spoof it. `POST /api/v1/auth/logout`, `GET /api/v1/auth/session` → `{me}` where `me` is `{user, organization, today}` or null (today = server date Asia/Kolkata). Public OpenAPI/Swagger/ReDoc routes are disabled.
- `POST /api/auth/forgot-password` (always generic 200; max 3 emails/hour/user), `POST /api/auth/reset-password {token,password}` (single-use, 30 min; bumps token_version → all sessions signed out; marks email verified).
- `POST /api/auth/verify-email {token}` (single-use, 24 h), `POST /api/auth/resend-verification` (auth).
- `GET /api/auth/activity` → last 25 audit events for the caller's org.
- Tokens stored only as sha256 in `password_resets` (field `kind`: reset|verify, TTL on expires_at). Links use `APP_URL` from backend/.env.
- Password rule: 8+ chars, upper, lower, digit (server + client). bcrypt via passlib.
- Frontend: `useMe()` (`lib/auth.ts`) guards `/app/*` in AppShell. `/login` & `/register` redirect to overview if signed in. Pages: `/forgot-password`, `/reset-password?token=`, `/verify-email?token=`, `/join?token=`.
- The shared API client reconciles CSRF through `GET /api/v1/auth/csrf` before every state-changing request, so stale signed cookies cannot lock login or other writes in a persistent 403 loop.
- Unsafe API requests are rejected by a compact, independently testable security middleware: it verifies same-origin context, signed CSRF token agreement, then applies no-sniff, no-referrer, and no-store response headers.
- Test credentials are read from `TEST_*_PASSWORD` environment variables when supplied; otherwise backend tests generate ephemeral strong passwords rather than storing reusable credentials in test source.

## Data isolation and roles
- The active `org_id` is read from the opaque server session and revalidated against a live membership on every request; request bodies never choose tenant context.
- Every customer query filters by the server-verified `org_id`; a record ID from another organization returns 404. Customer responses never include `org_id`.
- Owner: full business/team/customer/finance management. Admin: business, customer and finance management; manages Staff/Accountant access. Staff: customer management with read-only business profile and no finance access. Accountant: read-only business profile, read-only customer access for invoice selection, and finance access; customer writes remain denied.
- Users can belong to multiple organizations and switch only through a membership ID that is verified server-side against their user ID. Organization creation, switching, invitations, membership changes, registration, password reset, and customer write + audit pairs use MongoDB transactions.

## Data model (Mongo, string uuid `id`)
- users: id, name, email (unique, lowercase), email_verified, password_hash, token_version, created_at; legacy `org_id`/`role` fields are not trusted for authorization
- organizations: id, name, legal_name, gstin, pan, state_code, city, address, business_type, plan, owner_user_id, created_at (+ computed fy_label)
- memberships: id, user_id, org_id, role (`owner|admin|staff|accountant`), created_at; unique `(org_id,user_id)`
- sessions: sha256 token hash, user_id, active org_id, token_version, CSRF hash, expiry; no raw token stored
- invitations: id, org_id, normalized email, role, sha256 token hash, inviter_id, status, expiry, delivery
- subscriptions: one row per org, prepared with Free plan and no live gateway until Phase 7
- customers: id, org_id, name, contact_person, email, phone (10 digits), city, state_code, gstin, segment (retainer|project|lead|inactive), source, next_follow_up (YYYY-MM-DD|null), notes[{id,date,type(call|email|meeting|note),note}], created_at, updated_at
- invoices: id, org_id, customer snapshot, FY-scoped sequential number, server-calculated integer-paise line/tax/totals, draft/sent/partial/paid/overdue status, and append-only recorded payments
- expenses: id, org_id, date, vendor, category, amount/gst in integer paise, payment method, note, timestamps
- audit_logs: id, org_id, user_id, action, detail, at
- login_attempts: email, client_ip, at (TTL 1 day; lockout lookup index on email + client_ip + at), password_resets (TTL)

## Other endpoints
- `GET/PUT /api/v1/organization` — business profile (GSTIN/PAN/state validation).
- `GET/POST /api/v1/organizations`, `POST /api/v1/organizations/switch` — list/create/switch workspaces.
- `GET/PATCH/DELETE /api/v1/organization/members...`, invitation list/create/revoke/accept endpoints — team RBAC.
- `GET/POST /api/v1/customers`, `GET/PUT/DELETE /api/v1/customers/{id}`, `POST /api/v1/customers/{id}/notes`.

## Screens wired to real data
Overview (greeting, getting-started checklist, upcoming follow-ups), Customers (role-gated), Finance (live invoices, payments, expenses and summaries), Settings → Organizations, Business profile, Team & roles, Security activity, top-bar organization switcher, user role/identity, sign out, verify-email banner, invitation acceptance.

## Email
Emergent managed Resend; `EMERGENT_EMAIL_KEY`, `EMAIL_FROM_NAME=MAXIMUMOS` in backend/.env. Only verification + reset templates, server-side, recipient = account email. Note: `@example.com` recipients are blocked by the provider (logged, flow still returns 200); `delivered@resend.dev` works for tests.
