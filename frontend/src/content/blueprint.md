# MAXIMUMOS — Master Development Blueprint

**Revision 3.1 · Phase 2 continuation addendum**
*Tagline: “Your Business. Your AI Workforce.”*

> **Status legend.** **Implemented** = code exists, not a promise of completed testing or production readiness. **Planned · Phase N** = designed, not yet built. Phase 1 design is preserved. Phase 2 continuation adds real accounts, multi-organization memberships, roles, CSRF protection and transactions. Verification results are recorded in `memory/PHASE2_REPORT.md`. Finance, AI, analytics, reports and automations remain labelled sample/demo features.

### Phase 2 implementation addendum

- API calls use `/api/v1`. Protected legacy aliases retain the same checks; they do not bypass security.
- Opaque seven-day sessions are stored hashed in MongoDB and revoked on logout/reset. A session selects a live membership; every private query derives its organization from that server-side session.
- Registration creates an Owner, organization, membership and Free subscription atomically. Business profiles remain embedded in organizations to avoid unnecessary migration. INR and Asia/Kolkata are defaults.
- One user can create or join multiple organizations and switch explicitly. Invitations expire after three days and require the invited, verified email. Owner/Admin/Staff/Accountant roles are implemented now, not deferred to Phase 3. Owners cannot be removed or demoted by team controls; Admins cannot manage other Admins.
- Verification/reset/invitation email uses the managed Resend integration and its platform sender, not `noreply@maximumos.com`. Human inboxes and custom sender-domain configuration are still planned. Provider acceptance is not proof of inbox delivery.
- Passwords use bcrypt-SHA256 prehashing; existing bcrypt hashes remain usable. Reset invalidates all sessions and earlier reset links. Login abuse limits and signed CSRF tokens are enforced server-side.
- Replica-set MongoDB is required for transactions. A single-node development replica set is not a production high-availability deployment. Backups, restore drills, independent security audit and production load testing remain launch gates.
- Existing customer functionality is retained only; this continuation does not start additional Phase 3 CRM work. Subscription payments and paid entitlements remain Phase 7.

## Revision 3.1 — what changed

Revision 3.1 keeps every decision of Revision 3 and adds four clarifications requested by the founder:

1. **India's data-protection law is described as two instruments.** The *Digital Personal Data Protection Act, 2023* (the Act) and the *Digital Personal Data Protection Rules, 2025* (the Rules, notified 13 November 2025) are listed separately, with the Rules' phased commencement: **immediate**, **+12 months** and **+18 months (about May 2027)**. See §9.3.
2. **The 8-year financial retention period is a conservative platform policy, not a single legal rule.** Record-specific legal requirements (GST, Companies Act, Income-tax) continue to apply and may differ. See §4.6.
3. **GST e-invoicing stays extensible.** The invoice model reserves fields for the Invoice Registration Portal (IRP) format, Invoice Reference Number (IRN), acknowledgement number and signed QR code, so e-invoicing can be added later without a rebuild. See §4.4 and §7.4.
4. **Every operating-cost figure is labelled *Estimated* or *Confirmed*,** and all assumptions are listed. See §13.

---

## 1. Product overview

**What it is.** MAXIMUMOS is an AI-powered business management platform for Indian small businesses. One dashboard brings together finance, customers, sales analytics and automation, supported by five specialised AI agents.

**Who it is for (launch).** Small retail businesses, coaching centres, freelancers, digital agencies, service companies and other small businesses. **Later:** restaurants, clinics, manufacturers and international businesses.

**Core promise.** Simple enough for a first-time owner, powerful enough for a growing team.

**Five modules / agents**

| Agent | Responsibility | Where AI genuinely helps | Where normal code is used |
|---|---|---|---|
| AI Business Manager | Central assistant; understands the business, answers questions, routes to specialists, recommends actions | Natural-language Q&A, summaries, prioritisation | Fetching the numbers it explains |
| AI Finance Manager | Invoices, expenses, revenue, payments, dues, P&L | Explaining numbers, drafting reminders, categorising expenses | **All totals, taxes, round-off, P&L — deterministic server code** |
| AI Customer Manager | Customer database, contacts, history, leads, follow-ups, segments | Summarising history, suggesting next steps | Storage, search, filters, segments by rule |
| AI Sales Analyst | Dashboards, comparisons, product performance, trends, forecasts | Narrating trends | Aggregations; forecasts by simple statistical models first |
| AI Automation Agent | Reminders, follow-ups, email notifications, scheduled reports, workflows | Drafting message copy | Scheduling, triggers, delivery, retries |

**Design principle:** *AI explains, drafts and recommends; code calculates.* Money is never computed by a language model.

## 2. System architecture

```
Browser (React SPA)  ──HTTPS──▶  Ingress  ──/api/*──▶  FastAPI (Python)
                                                       │
                       ┌──────────────┬────────────────┼──────────────┬───────────────┐
                       ▼              ▼                ▼              ▼               ▼
                   MongoDB       AI Gateway       Email service   Payments        Scheduled jobs
                (tenant-scoped)  (model router,   (Resend)        (Razorpay,      (platform cron →
                                  usage meter)                     Phase 7)        /api/jobs/*)
```

- **Single origin.** The frontend calls relative `/api/...` paths, so no backend URL or secret ever appears in browser code.
- **Modular monolith.** One FastAPI service split into routers by module (`customers`, `finance`, `ai`, `automations`, `billing`, `admin`). *Why:* one deployable unit is cheaper and easier to test for an early-stage product; module boundaries let us extract a service later if load demands it.
- **Tenant context on every request.** Authentication middleware resolves `user → membership → org_id`; every repository function requires `org_id`. See §9.2.
- **Background work** (reminders, scheduled reports, AI batch jobs) runs as platform-scheduled jobs calling protected internal endpoints. *Why:* avoids running a separate queue cluster in the MVP.

## 3. Recommended technology stack

| Layer | Choice | Why | Trade-off |
|---|---|---|---|
| Frontend | React 19 + Vite + TypeScript (strict) + Tailwind CSS v4 + shadcn/ui | Fast builds, typed code, accessible components, consistent design system | No server-side rendering; marketing SEO handled with static meta and, if needed later, pre-rendering |
| Data fetching | TanStack Query | Caching, retries, background refresh; screens swap demo data for real APIs without redesign | One more library to learn |
| Charts | Recharts | Clean SVG charts, light bundle | Not suited to very large datasets (not needed) |
| Backend | Python 3 + FastAPI + Pydantic v2 | Async, automatic input validation, OpenAPI docs, excellent AI/ML ecosystem | Python is slower than Go for CPU-heavy work (not our bottleneck) |
| Database | MongoDB (motor async driver) | Flexible documents for invoices with line items, fast iteration, supported by Emergent | Fewer built-in relational guarantees → enforced by schema validation, unique indexes and transactions where needed |
| Auth | Email + password (bcrypt/argon2 hashing) with httpOnly session cookies; Google sign-in optional | No tokens in browser storage; resistant to XSS token theft | Requires CSRF protection (see §9) |
| AI | Provider-agnostic gateway: Google Gemini, OpenAI, Anthropic Claude | Pick model by task, fall back on outage | Must maintain prompt quality across providers |
| Email | Resend (transactional) + Google Workspace or Zoho Mail (human inbox) | Good deliverability, simple API | DNS (SPF/DKIM/DMARC) setup required |
| Payments | Razorpay (Phase 7) | UPI, cards, net banking, subscriptions for India | International gateway needed later |
| Hosting | Emergent managed deployment; GitHub for source control | One-click deploys, managed MongoDB | Platform-specific deployment steps |

**Not introduced (deliberately):** Next.js, Redis, Kafka, Kubernetes, microservices, a separate vector database. Each can be added when a measured need appears.

## 4. Database architecture

### 4.1 Multi-tenancy model

**Shared database, shared collections, `org_id` on every business record.** *Why:* simplest to operate at small-business scale, cheapest, and safe when isolation is enforced centrally in code plus compound indexes that start with `org_id`.

### 4.2 Collections

| Collection | Key fields | Notes |
|---|---|---|
| `users` | `id`, `email` (unique, lower-case), `password_hash`, `name`, `email_verified`, `mfa`, `status`, `created_at` | No business data here |
| `organizations` | `id`, `name`, `owner_user_id`, `plan`, `status`, `created_at` | The tenant |
| `memberships` | `org_id`, `user_id`, `role` (owner/admin/accountant/staff) | Unique `(org_id, user_id)` |
| `business_profiles` | `org_id`, `legal_name`, `gstin`, `pan`, `state_code`, `address`, `fy_start_month=4`, `invoice_prefix` | One per org |
| `customers` | `org_id`, `id`, `name`, `contact`, `email`, `phone`, `gstin`, `state_code`, `segment`, `tags`, `created_at` | |
| `leads` | `org_id`, `id`, `source`, `stage`, `value_paise`, `next_follow_up` | Converted leads link to a customer |
| `invoices` | see §4.4 | |
| `invoice_counters` | `org_id`, `gstin`, `fy`, `next_seq` | Atomic `$inc` gives gap-free numbering per GSTIN + FY |
| `expenses` | `org_id`, `date`, `category`, `vendor`, `amount_paise`, `gst_paise`, `mode`, `attachment_id` | |
| `transactions` | `org_id`, `type` (payment_in/out/refund), `invoice_id`, `amount_paise`, `method`, `reference` | Payments against invoices |
| `subscriptions` | see §6 | |
| `ai_usage` | `org_id`, `user_id`, `agent`, `provider`, `model`, `input_tokens`, `output_tokens`, `cost_micros_inr`, `period` | Monthly roll-ups for limits |
| `notifications` | `org_id`, `user_id`, `type`, `channel`, `status`, `payload`, `sent_at` | |
| `automation_jobs` | `org_id`, `key`, `enabled`, `schedule`, `last_run`, `next_run` | |
| `automation_runs` | `org_id`, `job_id`, `status`, `detail`, `at` | |
| `audit_logs` | `org_id`, `actor_user_id`, `action`, `target`, `ip`, `at`, `diff` | Append-only |
| `support_tickets` | `org_id`, `user_id`, `subject`, `status`, `messages[]` | |
| `platform_admins` | `user_id`, `role`, `mfa_required=true` | Separate from memberships (§11) |

### 4.3 Money and dates

- **Money is integer paise** (`amount_paise`) with a `currency` code (`"INR"` now; others later). *Why:* avoids floating-point errors; multi-currency ready.
- **Dates** are stored as UTC; "today" is anchored on the server in the business's time zone (Asia/Kolkata by default). Display format DD/MM/YYYY; financial year April–March, labelled "FY 2025-26".

### 4.4 Invoice model (e-invoice-ready)

```
invoice {
  org_id, id, number "NPS/2025-26/0042", seller_gstin, fy "2025-26",
  customer_id, customer_snapshot { name, gstin, address, state_code },
  issue_date, due_date, status: draft|sent|partial|paid|overdue|cancelled,
  place_of_supply, supply_type: intra|inter|export,
  lines[] { description, hsn_sac, qty, unit, rate_paise, discount_paise, gst_rate, taxable_paise },
  subtotal_paise, cgst_paise, sgst_paise, igst_paise, cess_paise, round_off_paise, total_paise,
  paid_paise, currency,
  einvoice { irn, ack_no, ack_date, signed_qr, irp_status, raw_response }   // reserved, null until enabled
}
```

- Customer and seller details are **snapshotted** so past invoices never change when a profile is edited.
- The `einvoice` block and line fields (`hsn_sac`, `unit`, `cess`) follow the structure of the government e-invoice schema closely enough that an IRP integration can be added as a new service without changing existing documents. *(Revision 3.1 clarification 3.)*

### 4.5 Indexes and validation

- Every tenant collection: compound index beginning with `org_id` (e.g. `(org_id, created_at desc)`, `(org_id, status, due_date)`).
- Unique: `users.email`; `(org_id, user_id)` on memberships; `(org_id, seller_gstin, fy, number)` on invoices.
- Pydantic models validate every request body; MongoDB JSON-schema validators guard critical collections (invoices, transactions, subscriptions).
- Multi-document writes that must succeed together (record payment + update invoice) use MongoDB transactions.

### 4.6 Retention *(Revision 3.1 clarification 2)*

- **Platform policy:** financial records (invoices, transactions, expenses, audit logs) are kept for **8 years** after the end of the financial year they belong to. *This is a conservative policy chosen by MAXIMUMOS, not a statement that one law requires exactly 8 years.*
- **Record-specific legal requirements still apply** and may be shorter or longer depending on circumstances, including GST record-keeping rules, Companies Act requirements for books of account, and Income-tax rules (which can extend where proceedings are pending). Businesses should confirm their obligations with their Chartered Accountant.
- Personal data not needed for those records is deleted or anonymised on account closure, in line with the DPDP framework (§9.3).

## 5. AI agent architecture

### 5.1 Components

1. **Orchestrator (Business Manager).** Classifies intent and routes to a specialist, or answers directly.
2. **Tools, not free text.** Agents call typed backend functions (`get_outstanding(org_id)`, `draft_reminder(invoice_id)`), which read tenant-scoped data. The model never sees other tenants' data and never computes totals.
3. **AI gateway.** One server-side module wraps all providers:
   - **Model routing by complexity:** small/fast model for classification and short drafts; larger model for multi-step reasoning and reports.
   - **Usage metering:** tokens in/out and estimated cost recorded per request in `ai_usage`.
   - **Monthly limits per plan**, checked *before* the call; friendly message when exceeded.
   - **Rate limiting** per org and per user.
   - **Fallback:** on timeout/5xx, retry once, then switch to an alternate provider; if all fail, return a clear "AI is busy" message — the rest of the app keeps working.
   - **Secrets** live only in server environment variables.
4. **Context minimisation.** Only the fields required for the question are sent; no passwords, no full customer lists.

### 5.2 Where machine learning is (and isn't) used

| Use | Approach | Phase |
|---|---|---|
| Totals, GST, P&L | Deterministic code | 4 |
| Expense categorisation | Rules first, then LLM suggestion the user confirms | 5 |
| Forecasting | Moving averages / seasonal baseline; ML only if it beats the baseline on real data | 6 |
| Churn/at-risk customers | Simple rules (inactivity, overdue) before any model | 6 |

### 5.3 Difficult or expensive for the MVP

- Fully autonomous agents that act without confirmation → **not in MVP**; every action needs a user click.
- Long-term memory / vector search over all documents → deferred until usage justifies cost.
- Voice assistants and regional-language speech → future phase.

## 6. Subscription architecture

| Plan | Price / month | Indicative limits |
|---|---|---|
| Free | ₹0 | 1 user · 25 customers · 10 invoices/month · 25 AI requests/month |
| Starter | ₹299 | 2 users · 200 customers · unlimited invoices · 300 AI requests · 14-day free trial, no card |
| Professional | ₹599 | 5 users · 800 customers · all agents · 1,000 AI requests · analytics & automations |
| Business | ₹1,199 | 15 users · roles & audit log · 3,000 AI requests · priority support |

*Every new business starts with the 14-day Starter trial (no card); afterwards it stays on Free unless it picks a paid plan. Counter sales billed to "Walk-in customer" don't count toward the customer limit. No GST is charged while MAXIMUMOS is not GST-registered.*

**`subscriptions` document:** `org_id`, `plan`, `status` (trialing/active/past_due/cancelled/expired), `current_period_start/end`, `cancel_at_period_end`, `gateway` ("razorpay"), `gateway_subscription_id`, `grace_until`, `history[]`.

- **Feature gating** through one server function `entitlements(org_id)` used by every endpoint and mirrored to the UI.
- **Upgrade:** immediate, prorated where the gateway supports it. **Downgrade:** at period end; data above new limits becomes read-only, never deleted.
- **Renewal tracking:** reminders 7 and 1 day before renewal.
- **Cancellation:** at period end; account falls back to Free.
- **Failed payments:** status `past_due`, gateway retries, emails on day 0/3/7, **7-day grace period**, then downgrade to Free.

## 7. Payment integration plan (Phase 7)

1. Razorpay account + KYC; test-mode keys stored server-side only.
2. Plans created in Razorpay mirroring §6; checkout launched from Settings → Plan & billing.
3. **Webhooks** (`subscription.activated`, `charged`, `pending`, `halted`, `cancelled`, `payment.failed`) verified with HMAC signatures before processing; idempotent handling by event id.
4. **Source of truth:** webhook state, never the browser redirect.
5. GST-compliant subscription invoices issued by MAXIMUMOS to customers.
6. International gateway (e.g. Stripe) evaluated after India launch.

### 7.4 Customer invoices vs e-invoicing

MAXIMUMOS will help businesses issue GST tax invoices from Phase 4. **E-invoicing through the government IRP is not in the MVP**; it applies to businesses above the notified turnover threshold. The invoice model (§4.4) is designed so IRN, acknowledgement and signed QR can be added later without a rebuild.

## 8. Email and notification plan

| Address | Purpose |
|---|---|
| hello@maximumos.com | General enquiries (human inbox: Google Workspace or Zoho Mail) |
| support@maximumos.com | Support tickets |
| billing@maximumos.com | Billing questions |
| noreply@maximumos.com | Transactional email via Resend |

**Automated emails:** welcome, email verification, password recovery, payment confirmation, subscription reminders, invoice notifications (to the business's customers), payment reminders, scheduled reports.

- Domain authentication with SPF, DKIM and DMARC before launch.
- Templates versioned in code; every send logged in `notifications`.
- Unsubscribe links for non-essential emails.
- **WhatsApp Business API** is a future phase (needs Meta business verification and approved templates).

## 9. Security architecture

### 9.1 Controls

- **Passwords:** argon2id or bcrypt, never logged. Login rate-limited with lockout after repeated failures.
- **Sessions:** httpOnly, Secure, SameSite cookies; rotation on login; server-side revocation; optional TOTP 2FA (mandatory for platform admins).
- **CSRF:** SameSite cookies + CSRF token on state-changing requests.
- **XSS:** React escaping, no raw HTML from users, Content-Security-Policy headers.
- **NoSQL injection:** Pydantic types reject operator objects; queries built only from typed values.
- **File uploads:** size/type allow-list, server-side content sniffing, private object storage, signed URLs.
- **Secrets:** environment variables on the server only; never in frontend code or Git.
- **Payments:** webhook signature verification; idempotency keys.
- **Audit logging:** sign-ins, role changes, invoice edits/cancellations, exports, admin actions.
- **Backups:** managed daily database backups + periodic restore tests.
- **Monitoring:** structured logs, error tracking, uptime checks, alerting.

### 9.2 Tenant isolation (most important rule)

1. `org_id` comes **only** from the authenticated session, never from the request body or URL.
2. All data access goes through a repository layer that **requires** `org_id`.
3. Automated tests attempt cross-tenant reads/writes on every endpoint and must receive 404.
4. Admin access to tenant data is read-only by default, reason-logged and audited.

### 9.3 India's data-protection framework *(Revision 3.1 clarification 1)*

| Instrument | Status |
|---|---|
| **Digital Personal Data Protection Act, 2023** | Enacted August 2023. Provides the legal framework; most obligations take effect through the Rules. |
| **Digital Personal Data Protection Rules, 2025** | Notified **13 November 2025**, with phased commencement: |
| — Immediate | Provisions on the Data Protection Board and related administrative rules |
| — +12 months (≈ November 2026) | Consent Manager registration provisions |
| — +18 months (≈ May 2027) | Main obligations for Data Fiduciaries: notices, consent, security safeguards, breach notification, retention/erasure, children's data |

MAXIMUMOS will be compliant **before** the 18-month date: clear privacy notice, purpose-limited collection, consent records, breach-response runbook, data-principal request handling (access, correction, erasure) and a grievance contact. *This summary is not legal advice; a qualified lawyer should review before launch.*

## 10. UI/UX design system *(Built in Phase 1)*

- **Theme:** dark luxury. Page `#0B0F19`, panels `#111827`, borders `#1E293B`; accents electric blue `#38BDF8` / `#2563EB` and violet `#A78BFA`; success `#34D399`, warning `#FBBF24`, danger `#F87171`.
- **Typography:** Outfit (headings), Plus Jakarta Sans (body), JetBrains Mono (numbers, codes, GSTINs).
- **Surfaces:** solid panels with 1 px borders; subtle glass only for overlays (top bar, mobile nav, hero cards).
- **Motion:** 150–350 ms fades and lifts; no flashing or heavy neon.
- **Charts:** thin strokes, dark grid, rupee-formatted tooltips.
- **Honesty components:** "Demo mode · Sample data" badge; "Planned · Phase N" tags.
- **Localisation:** ₹ with lakh/crore grouping (₹1,23,456.00), DD/MM/YYYY, FY April–March.
- **Responsive:** full sidebar on desktop, icon rail on tablet, bottom bar + drawer on mobile.
- **Navigation:** Overview, AI Assistant, Customers, Finance, Sales Analytics, Automations, Reports, Settings.

## 11. Administrator architecture

- **Separate app area** (`/admin`) and **separate API prefix** (`/api/admin/*`) guarded by the `platform_admins` collection — a business owner role can never grant admin rights.
- **Mandatory 2FA**, short sessions, optional IP allow-list.
- **Capabilities:** manage users and organisations (suspend/restore), manage subscriptions and refunds, revenue dashboard (MRR, churn), AI spend by provider/model/org, usage analytics, support tickets, system health (error rates, job failures, webhook backlog), platform configuration (plan limits, feature flags, model routing).
- **Every admin action is audit-logged**; viewing tenant data requires a reason.

## 12. Development roadmap

| Phase | Scope | Exit test |
|---|---|---|
| 0 | Product architecture & blueprint | Founder approval ✅ |
| **1** | **Landing page, design system, dashboard UI with sample data, /blueprint viewer** | **All screens, navigation and forms work on desktop/tablet/mobile with zero console errors — Built** |
| **2** | **Authentication, transactional database, multi-organization memberships, four roles, invitations, audit log, email verification & password reset** | **Must pass authentication, RBAC, transaction and cross-tenant tests before Phase 3 approval** |
| 3 | Customers & CRM (leads, pipeline, follow-ups, segments) | Preserve existing customer CRUD; expand only after Phase 2 passes |
| 4 | Finance: GST invoices, numbering, payments, expenses, P&L, exports | Tax/total unit tests; numbering concurrency test |
| 5 | AI Business Assistant + specialised agents, usage limits, fallbacks | Limit enforcement, fallback and no-leak tests |
| 6 | Sales analytics & forecasting | Aggregation accuracy vs fixtures; baseline-beating forecast |
| 7 | Razorpay payments & subscriptions | Test-mode lifecycle incl. failed payment & webhooks |
| 8 | Email (Resend), automations, WhatsApp (if approved) | Delivery logs, retries, unsubscribe |
| 9 | Separate Admin Console | Platform roles, admin MFA and audited support access |
| 10 | Security audit, performance testing, production deployment & launch | No high/critical findings; backups, monitoring, runbooks and legal pages live |

Each phase is independently testable and does not rebuild working modules.

## 13. Estimated third-party expenses *(Revision 3.1 clarification 4)*

Every figure is labelled **Estimated** (our planning assumption) or **Confirmed** (fixed by our own decision or a signed quote/invoice on file). **No vendor price is marked Confirmed until a quote or invoice is on file.** Vendor prices change — verify on each provider's pricing page before committing.

| Item | Monthly cost (early stage, ~100 businesses) | Label |
|---|---|---|
| Hosting + managed database (Emergent deployment) | Per Emergent plan / credits | Estimated |
| Domain `maximumos.com` | ≈ ₹100–150 (₹1,200–1,800 / year) | Estimated |
| Business email (Google Workspace or Zoho Mail, 3–4 inboxes) | ≈ ₹500–1,500 | Estimated |
| Transactional email (Resend) | ₹0 on a free tier at low volume; ≈ ₹1,700+ when a paid tier is needed | Estimated |
| AI APIs (mixed small/large models) | ≈ ₹2–10 per active business per month at the indicative limits | Estimated |
| Payment gateway (Razorpay) | ≈ 2% per successful transaction + GST on the fee | Estimated |
| WhatsApp Business API (future) | Per-conversation fees + provider fee | Estimated |
| Error monitoring / uptime | ₹0 on free tiers initially | Estimated |
| Subscription prices charged to customers (₹0 / ₹299 / ₹599 / ₹1,199) | Revenue, not cost | **Confirmed** (founder decision) |

**Assumptions:** 100 active businesses; 60% on Free; average AI usage at 50% of plan limit; average AI request ≈ 1,500 input + 400 output tokens, 80% routed to small models; exchange rate ≈ ₹85–90 per US$; email volume < 3,000/month initially; prices exclude GST.

## 14. Technical risks and solutions

| Risk | Impact | Mitigation |
|---|---|---|
| Cross-tenant data leak | Critical | Session-derived `org_id`, repository layer, automated isolation tests (§9.2) |
| AI gives wrong numbers | High | Numbers come only from tools/code; AI cannot write financial records |
| AI cost overrun | High | Per-plan limits, routing to small models, per-org spend alerts |
| AI provider outage | Medium | Fallback provider; core app independent of AI |
| GST rule changes | Medium | Tax rates/config in data, not code; CA review each quarter |
| Invoice-number gaps/duplicates | Medium | Atomic counters per GSTIN+FY; unique index |
| Email deliverability | Medium | SPF/DKIM/DMARC, warm-up, bounce handling |
| Payment webhook failures | Medium | Signature check, idempotency, reconciliation job |
| Low-end mobile performance | Medium | Lightweight charts, code splitting, mobile-first testing |
| Regulatory (DPDP) | Medium | Compliance before May 2027 obligations; legal review |

## 15. Testing strategy

- **Unit tests:** tax, totals, round-off, numbering, entitlement checks (pytest).
- **API tests:** every endpoint, including negative cases and **cross-tenant isolation**.
- **End-to-end tests:** Playwright on desktop, tablet and mobile viewports for core journeys.
- **Security tests:** dependency scanning, OWASP checks, auth/session tests (Phase 9).
- **Performance tests:** load tests on dashboards and invoice creation (Phase 9).
- **Release gate:** type-check, API smoke and browser happy-path must pass before every deploy.

## 16. Deployment strategy

- **Environments:** preview (every change) → production.
- **Source control:** GitHub; main branch protected; tagged releases per phase.
- **Configuration:** environment variables per environment; no secrets in code.
- **Database:** managed MongoDB with daily backups and restore drills; additive migrations scripted.
- **Monitoring:** health endpoint, error tracking, uptime alerts, job-failure alerts.
- **Rollback:** redeploy previous release; database changes kept backward-compatible.
- **Launch checklist (Phase 10):** legal pages, DPDP notices, email DNS, Razorpay live keys, backups verified, admin 2FA enforced.

---

### Features deliberately excluded from the MVP

Autonomous AI actions without confirmation · government e-invoicing (IRP) integration · WhatsApp automation before Meta approval · multi-currency billing · inventory management · payroll · native mobile apps · regional-language voice. Each is designed for, not built.

*End of Blueprint Revision 3.1.*
