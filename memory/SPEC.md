# MAXIMUMOS — Living Spec (Phase 6)

"Your Business. Your AI Workforce." AI business-management SaaS for Indian small businesses.
Full architecture: `frontend/src/content/blueprint.md` (Blueprint Rev 3.1), rendered read-only at `/blueprint`.

## Status by phase
- Phase 1 (Built): landing, design system, 8 dashboard sections, /blueprint.
- Phase 2 (Built): real email+password accounts, replica-set MongoDB transactions,
  strict per-business data isolation, multi-business membership, Owner/Admin/Staff/Accountant RBAC, audit log,
  email verification + password reset + team invitations via Emergent-managed email (Resend).
- Phase 3 (Built): Customers CRUD, lead/retainer/project/inactive segmentation, search, follow-up dates, and customer activity notes.
- Phase 4 (Built): tenant-scoped, server-numbered invoices with integer-paise GST calculations, send/payment state changes, expense records and cash/GST summaries. Statutory reporting, PDF/email delivery, e-invoicing and payment-gateway reconciliation remain future work.
- Phase 5 (Built): AI Assistant on Google Gemini (free tier by default) through a guarded, metered gateway — four role-gated agents, plan limits checked before every call, retry + model fallback, per-request token/cost metering, deterministic tenant-scoped context. Payment reminders: overdue/due-soon queue, AI-drafted reminders that must pass a fact check (else a template), and a reminder log. Expense categorisation suggestions and automatic reminder delivery remain future work (Phase 8 automations).
- Phase 6 (Built): live Sales Analytics (monthly billed/collected/expenses vs same month last year, FY growth, average monthly billing, active customers, collection rate, days to get paid, top customers, what's selling by invoice line, lead-source conversion), a backtested statistical forecast that replaces the naive baseline only when it beats it, and rule-based at-risk customers. Overview's performance section (KPIs, chart, needs-attention, recent invoices) is now live for finance roles. The Sales Analyst / Business Manager AI receive the forecast and at-risk facts.
- Billing (Phase 7, part 1 — Built): server-side plan catalog showing exactly what each plan includes (limits, included features, "coming soon"), a one-click 14-day Starter trial (no card), Razorpay autopay (UPI Autopay / card / e-mandate) with the first charge deferred to the trial end, owner-only cancel, signature-verified webhooks. Live payments need Razorpay keys (see Billing below). Plan-feature gating (e.g. analytics only on Professional) is NOT enforced yet — only AI request limits follow the plan.
- Still SAMPLE data (labelled): Automations, Reports, top-bar notifications. Topbar badge `sample-sections-badge`.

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
- invoices: id, org_id, customer snapshot, FY-scoped sequential number, server-calculated integer-paise line/tax/totals, draft/sent/partial/paid/overdue status, append-only recorded payments, and append-only `reminders[{id, sent_on, channel(whatsapp|email|phone|sms|other), note, by_user_id, at}]`
- ai_usage: one row per AI attempt — org_id, user_id, feature (chat|reminder_draft), agent, provider, model, status (ok|blocked|failed), period YYYY-MM (IST), input/output/thought tokens, cost_micros_inr (estimated at paid rates), billing, fallback_used, attempts, latency_ms, at
- ai_usage_counters: unique (org_id, period) — requests, tokens, cost; the monthly allowance is reserved atomically here before each call and refunded if every model fails
- ai_messages: id, org_id, user_id, agent, author (user|assistant), text, at, model — one private thread per user per business
- expenses: id, org_id, date, vendor, category, amount/gst in integer paise, payment method, note, timestamps
- audit_logs: id, org_id, user_id, action, detail, at
- login_attempts: email, client_ip, at (TTL 1 day; lockout lookup index on email + client_ip + at), password_resets (TTL)

## Other endpoints
- `GET/PUT /api/v1/organization` — business profile (GSTIN/PAN/state validation).
- `GET/POST /api/v1/organizations`, `POST /api/v1/organizations/switch` — list/create/switch workspaces.
- `GET/PATCH/DELETE /api/v1/organization/members...`, invitation list/create/revoke/accept endpoints — team RBAC.
- `GET/POST /api/v1/customers`, `GET/PUT/DELETE /api/v1/customers/{id}`, `POST /api/v1/customers/{id}/notes`.

## AI (Phase 5)
- Config (backend/.env, all optional — the app boots without them): `GEMINI_API_KEY` (absent → assistant shows "not set up", reminder drafts use the template), `GEMINI_MODEL_SMALL` (default `gemini-3.1-flash-lite`), `GEMINI_MODEL_LARGE` (default `gemini-3.6-flash`), `GEMINI_BILLING` free|paid (default free; free tier lets Google use prompts to improve products — shown in the UI), `AI_TIMEOUT_SECONDS` (25), `AI_USD_INR` (88, for cost estimates).
- `lib/ai_provider.py` (no DB): Gemini `generateContent` adapter. Routing: drafts and short questions → small model; Business Manager, long or analytical questions → large. Thinking kept minimal/low. Transient errors (timeout, 429, 5xx) retry once, then fall back to the other model; 404 skips to fallback; other 4xx stop. All failing → "AI is busy" 503.
- `lib/ai_gateway.py`: plan limits (free 25, starter 300, professional 1,000, business 3,000 requests per IST month; plan read from `subscriptions`, not `organizations.plan`), rate limits 8/min per user and 20/min per business, atomic reservation + refund, usage rows.
- `lib/ai_context.py`: deterministic, role-gated facts (finance sections: owner/admin/accountant; CRM sections: owner/admin/staff). Never selects phone, email, GSTIN, address, contact person or notes. Data is fenced in `<business_data>` and treated as data, not instructions. Agents: business (all roles), finance (owner/admin/accountant), customer (owner/admin/staff), sales (owner/admin).
- `lib/reminder_drafts.py`: AI writes reminder wording only; a draft must contain the invoice number and exact balance and no other ₹ amount, brackets or placeholders, otherwise the deterministic template is returned with a notice. Limit reached / not configured / busy also fall back to the template.
- Endpoints: `GET /api/v1/assistant/usage`, `GET /api/v1/assistant/context?agent=` (exactly what the agent sees; shown in the UI), `GET/POST/DELETE /api/v1/assistant/messages`; `GET /api/v1/finance/reminders`, `POST /api/v1/finance/invoices/{id}/reminder-draft {tone}`, `POST /api/v1/finance/invoices/{id}/reminders {channel, note}` (finance roles only; audited as `invoice.reminder_logged`).
- Nothing is sent automatically: the UI offers copy, WhatsApp (`wa.me`) and email links, then the user logs the reminder.

## Analytics (Phase 6)
- `lib/analytics.py` is pure (no DB) and fixture-tested in `tests/test_unit_analytics.py`. Billing counts every non-draft invoice by issue month (`total_paise`, GST included); collections by payment `received_on`; expenses by date; months are IST calendar months and the window ends with the current, partial month.
- Forecast: monthly billed for completed months since the first billing month (≥ 4 needed, else `insufficient_data` with an explicit message). Candidates, simplest first: same as last month (baseline), 3- and 6-month averages, 6-month least-squares trend, same month last year (≥ 12 months), last year adjusted for growth (≥ 15). Each is scored by one-step-ahead MAE on the last ≤ 6 months; the lowest wins and ties go to the simpler model, so a method is only used when it beats the baseline. Averages hold flat over the 3-month horizon, the trend extrapolates its fitted line, seasonal models read last year's actual months. Range = 80th-percentile backtest error (min 5% of the forecast) × √step.
- At-risk rules (non-inactive customers): overdue balance (high if > 30 days), retainer not invoiced in 45 days (high > 90) or never invoiced after 45 days, project with no new invoice in 120 days, follow-up more than 7 days late, lead older than 21 days with no upcoming follow-up. High if any high rule or ≥ 3 reasons.
- Endpoints (owner/admin/accountant; staff 403): `GET /api/v1/analytics/summary?months=6|12`, `GET /api/v1/analytics/forecast`, `GET /api/v1/analytics/at-risk`. Plan gating (Professional) waits for Phase 7 subscriptions.
- Deep links: `/app/customers?customer=<id>` opens a customer; `/app/assistant?agent=<key>&prompt=<text>` preselects an agent and prefills (never auto-sends).

## Billing (plans, trial, autopay)
- Catalog: `lib/plans.py` (served publicly at `GET /api/v1/billing/plans`; Landing, Register and Settings all render it). Free ₹0 · Starter ₹299 · Professional ₹599 · Business ₹1,199 per month + 18% GST (₹352.82 / ₹706.82 / ₹1,414.82). AI requests per month come from here (25 / 300 / 1,000 / 3,000).
- Trial (founder decision 2026-11-12): Starter for 14 days, trial-first — no card or mandate to start. One trial per business and per person (`trial.started_by`). Starts from Settings → Plan & billing, or at sign-up via `/register?plan=starter` ("Start 14-day free trial" on Landing). Without autopay the business returns to Free when the trial ends; nothing is charged. Owner sees a banner throughout the trial (amber in the last 3 days).
- State is resolved at read time by `lib/billing.resolve()` (no background job): free → trial → trial_converting (autopay on, first charge pending, ≤ 3 days) → active → past_due (7-day grace) / cancelled (access until period end) → free. A failed FIRST charge gets no grace.
- Autopay: `POST /billing/checkout {plan}` creates a Razorpay subscription (during the trial `start_at` = trial end, so the first charge is on day 15); Razorpay Checkout authorises the mandate; `POST /billing/checkout/verify` checks HMAC(payment_id|STORED subscription_id, key_secret). Plan activation, renewals, failures and cancellations come only from `POST /billing/webhooks/razorpay` (HMAC of raw body with webhook secret, de-duplicated by `x-razorpay-event-id` in `billing_events`, 180-day TTL). That path is the only CSRF exemption (`lib/http_security.SIGNATURE_AUTHENTICATED_PATHS`, exact match). `POST /billing/cancel` cancels at the provider first (immediately during trial, at cycle end when paid). Owner-only: trial, checkout, verify, cancel.
- Go-live config in backend/.env: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and `RAZORPAY_PLAN_STARTER` / `_PROFESSIONAL` / `_BUSINESS` (monthly plans created in the Razorpay dashboard at the GST-inclusive price). Webhook URL: `<PUBLIC_APP_URL>/api/v1/billing/webhooks/razorpay`, events subscription.*. Without keys checkout returns 503 "not set up" and trials still work.
- Not yet: trial-ending reminder emails (Phase 8 scheduler), switching between paid plans (support handles it), GST invoices for subscriptions, enforcement of user/customer/invoice limits and plan features.

## Screens wired to real data
Overview (greeting, getting-started checklist, upcoming follow-ups, collections strip, and for finance roles live KPIs, billed-vs-expenses chart, needs-attention and recent invoices), Sales Analytics (finance roles), Customers (role-gated), Finance (live invoices, payment reminders, payments, expenses and summaries), AI Assistant (live chat, usage meter, context preview), Settings → Organizations, Business profile, Team & roles, Security activity, top-bar organization switcher, user role/identity, sign out, verify-email banner, invitation acceptance.

## Email
Emergent managed Resend; `EMERGENT_EMAIL_KEY`, `EMAIL_FROM_NAME=MAXIMUMOS` in backend/.env. Only verification + reset templates, server-side, recipient = account email. Note: `@example.com` recipients are blocked by the provider (logged, flow still returns 200); `delivered@resend.dev` works for tests.
