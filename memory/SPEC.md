# MAXIMUMOS — Living Spec (Phase 2)

"Your Business. Your AI Workforce." AI business-management SaaS for Indian small businesses.
Full architecture: `frontend/src/content/blueprint.md` (Blueprint Rev 3.1), rendered read-only at `/blueprint`.

## Status by phase
- Phase 1 (Built): landing, design system, 8 dashboard sections, /blueprint.
- Phase 2 (Built): real email+password accounts, MongoDB, strict per-business data isolation, owner role, audit log,
  email verification + password reset via Emergent-managed email (Resend). Team invites/extra roles deferred to Phase 3.
- Built early (Phase 3 scope): Customers CRUD, search, segment filters, follow-up dates, activity notes.
- Still SAMPLE data (labelled): Overview KPIs/chart/AI recs/recent invoices, AI Assistant, Finance, Sales Analytics,
  Automations, Reports, Settings → billing/notifications. Topbar badge `sample-sections-badge`.

## Auth
- `POST /api/auth/register` creates organization + owner user, sets httpOnly Secure SameSite=Lax cookie `mx_session` (JWT HS256, 7 days, carries user id + token_version). Fires verification email in background.
- `POST /api/auth/login` (5 failures / 15 min per email → 429), `POST /api/auth/logout`, `GET /api/auth/me` → `{user, organization, today}` (today = server date Asia/Kolkata).
- `POST /api/auth/forgot-password` (always generic 200; max 3 emails/hour/user), `POST /api/auth/reset-password {token,password}` (single-use, 30 min; bumps token_version → all sessions signed out; marks email verified).
- `POST /api/auth/verify-email {token}` (single-use, 24 h), `POST /api/auth/resend-verification` (auth).
- `GET /api/auth/activity` → last 25 audit events for the caller's org.
- Tokens stored only as sha256 in `password_resets` (field `kind`: reset|verify, TTL on expires_at). Links use `APP_URL` from backend/.env.
- Password rule: 8+ chars, upper, lower, digit (server + client). bcrypt via passlib.
- Frontend: `useMe()` (`lib/auth.ts`) guards `/app/*` in AppShell → redirect `/login` on 401. `/login` & `/register` redirect to overview if signed in. Pages: `/forgot-password`, `/reset-password?token=`, `/verify-email?token=`.

## Data isolation
`org_id` is read from the user record in Mongo on every request (never from the client). Every customer query filters `{id, org_id}`; another org's id → 404. Responses never include org_id.

## Data model (Mongo, string uuid `id`)
- users: id, org_id, name, email (unique, lowercase), role "owner", email_verified, password_hash, token_version, created_at
- organizations: id, name, legal_name, gstin, pan, state_code, city, address, business_type, plan, owner_user_id, created_at (+ computed fy_label)
- customers: id, org_id, name, contact_person, email, phone (10 digits), city, state_code, gstin, segment (retainer|project|lead|inactive), source, next_follow_up (YYYY-MM-DD|null), notes[{id,date,type(call|email|meeting|note),note}], created_at, updated_at
- audit_logs: id, org_id, user_id, action, detail, at
- login_attempts (TTL 1 day), password_resets (TTL)

## Other endpoints
- `GET/PUT /api/organization` — business profile (GSTIN/PAN/state validation).
- `GET/POST /api/customers`, `GET/PUT/DELETE /api/customers/{id}`, `POST /api/customers/{id}/notes`.

## Screens wired to real data
Overview (greeting, getting-started checklist, upcoming follow-ups), Customers (all), Settings → Business profile, Team (owner only), Security (activity log), top bar (business name, state, FY, GSTIN, user initials, sign out), verify-email banner.

## Email
Emergent managed Resend; `EMERGENT_EMAIL_KEY`, `EMAIL_FROM_NAME=MAXIMUMOS` in backend/.env. Only verification + reset templates, server-side, recipient = account email. Note: `@example.com` recipients are blocked by the provider (logged, flow still returns 200); `delivered@resend.dev` works for tests.
