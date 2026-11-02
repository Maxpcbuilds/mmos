# MAXIMUMOS — Living Spec (Phase 1)

"Your Business. Your AI Workforce." AI business-management SaaS for Indian small businesses.
Full architecture: `frontend/src/content/blueprint.md` (Blueprint Rev 3.1), rendered read-only at `/blueprint`.

## Phase 1 scope (current)
Frontend-only UI on clearly labelled **sample data**. No auth, no DB writes, no AI, no payments, no email.
Backend is the untouched template (`GET /api/` hello). Nothing is saved anywhere.

## Routes
- `/` landing (hero, 5 agents, features, pricing ₹0/₹299/₹599/₹1,199, FAQ, footer)
- `/login`, `/register` (validation: email, password strength ≥3/4, business name, type, optional GSTIN regex; `?plan=` shows chosen plan). Submit → `/app/overview` + toast "Demo mode — no account was created."
- `/blueprint` markdown viewer with TOC
- `/app/*` shell: overview, assistant, customers, finance, analytics, automations, reports, settings. `/app` → overview; unknown → `/`.

## Data layer
`frontend/src/lib/demo-data.ts` — typed shapes mirroring Rev 3.1 model (org_id, *_paise integers, currency "INR", invoice no. `NPS/2025-26/####` per GSTIN+FY, reserved `einvoice` block). Screens read via `useDemo(key, getter)` (TanStack Query) so Phase 2+ swaps getters for `apiGet`.
Demo org: Nimbus Pixel Studio, Bengaluru, Karnataka, GSTIN 29ABCPN1234F1Z5, FY 2025-26, demo "today" 15/03/2026.
Seed facts: 12 customers (5 retainer, 4 project, 2 lead, 1 inactive), 10 invoices (#0039–#0048; 3 overdue = ₹2,15,940), 9 March expenses, 5 automations, 6 sample runs, 4 team members.

## Honesty rules
`data-testid="demo-mode-badge"` on top bar/auth/landing; "Planned · Phase N" tags (`phase-tag-*`) on every not-live feature; chat input disabled ("AI connects in Phase 5"); forecast labelled illustrative (Phase 6).

## Auth roles
None in Phase 1 (no login). Real auth arrives in Phase 2.
