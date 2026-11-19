# Security review — Phase 10 (14 November 2026)

Scope: the whole application as it stands after Phases 1–10: backend API (`/api/v1`, `/api/admin`), the React
app, dependencies and configuration. Method: route-by-route review of every endpoint and its guard,
targeted code review (sessions, CSRF, tenancy, admin console, payments, AI, email, uploads, redirects),
dependency audits (`pip-audit`, `npm audit`), and automated tests. Exit criterion (blueprint §12):
**no open high or critical findings.** Result: **met**. Everything found is fixed, apart from the accepted
low-risk items at the end.

## Findings fixed in Phase 10

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | High (data integrity) | Finance summary, reports (including the GST summary), AI facts, the reminder queue, analytics and automations read at most the first 2,000 / 5,000 / 10,000 records. A busy business would get silently wrong totals within weeks. | All calculations read every record (`to_list(None)`); only on-screen lists stop at 10,000 rows (`LIST_LIMIT`). |
| 2 | Medium | Sign-up, email-verification and password-reset rate limits were counted per connecting address. Behind the hosting proxy that is the same for everyone, so one person could block sign-ups and password resets for all users. | Keyed on the real client address (`client_ip`, which trusts `X-Forwarded-For` only from the internal proxy), like sign-in. |
| 3 | Medium | `python-jose` 3.5.0 (HS256 token forgery, PYSEC-2026-4298, plus `ecdsa` timing issue) was installed but never used. | Removed from `requirements.txt`. |
| 4 | Medium | `pymongo` 4.18.2: BSON decoder buffer over-read (CVE-2026-106435). | Upgraded to 4.18.3. |
| 5 | Medium (privacy) | The sign-up “I agree” box was checked only in the browser; no consent record; no Privacy Policy, Terms or Refund pages. | Server requires `accept_terms` (validated even when omitted) and stores the policy version, time and IP. `/privacy`, `/terms`, `/refunds` and `/contact` are live. |
| 6 | Medium (privacy) | No way to exercise DPDP rights (access, erasure). | Self-service downloads (personal and whole business, also while suspended), “Privacy & my data” requests, and audited admin tools to erase a person or close a business. |
| 7 | Low | API responses lacked HSTS, CSP, frame and permissions headers; app pages had no Content-Security-Policy. | API: `Strict-Transport-Security`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`, `Permissions-Policy`, `COOP`. Pages (production builds): CSP allowing only our own origin and Razorpay. Tested against the real Razorpay checkout with 0 violations. |
| 8 | Low | Unhandled errors returned a bare 500 with no record. | JSON 500 with a reference id; a data-free record (type, masked path, file:line) for 14 days, shown on System health. |
| 9 | Low | An AI answer could keep a user waiting over a minute when the provider was slow. | Per-request timeout 12 s, total 22 s, a timeout skips straight to the other model. |
| 10 | Low | The `shadcn` command-line tool (and through it `zod`, `minimatch`, `deepmerge` advisories) was listed as a runtime dependency. None of it reached the browser bundle. | Moved to `devDependencies`; `npm audit --omit=dev` is clean. |

## Checked and found sound

- **Separation between businesses:** `org_id` comes only from the session. An automated test opens all 20 endpoints that take a record id with another business's ids (all 404, nothing changed) and checks every list endpoint shows nothing of the other business (`tests/test_tscheck_isolation_all_endpoints.py`). A unit test fails if a new id endpoint is added without being covered (`tests/isolation_routes.py`).
- **Public endpoints:** 23, all intended (sign-in and sign-up, password reset, email verification, customer payment pages by unguessable token, unsubscribe, platform status and legal details, Razorpay webhook with HMAC check), all rate-limited.
- **Sessions:** opaque random tokens stored as hashes, server-revocable, 7 days, bound to a signed CSRF token; every change also needs a matching `Origin`. Admin console: separate cookie (`SameSite=Strict`, path-scoped), mandatory authenticator code, 8 h / 30 min idle, reason-logged access to business data.
- **Passwords:** bcrypt (SHA-256 pre-hash), lockout per email and address.
- **Injection:** request bodies use strict Pydantic models (unknown fields rejected); the only regex built from input is escaped; no `$where`/JS queries.
- **XSS:** React escaping everywhere; no `dangerouslySetInnerHTML`; AI answers render as Markdown without raw HTML; emails are built from escaped templates and checked before sending.
- **Redirects:** the only redirect parameter (`next` after sign-in) accepts invitation links only.
- **Server-side requests:** only to fixed hosts (Gemini, Razorpay, Emergent email, Cloudflare DNS, backup storage); no user-supplied URLs are fetched. No file uploads exist.
- **Payments:** webhook signatures verified before use, events de-duplicated, browser redirects never trusted, missed webhooks reconciled by polling.
- **Secrets:** only in server environment variables; `backend/.env` is git-ignored; the launch checklist reports whether secrets are set, never their values.

## Accepted residual risks (low)

1. **Framing of app pages.** A `<meta>` CSP cannot forbid framing, and cookies use `SameSite=None` so the Emergent preview iframe works. Changes still need the signed CSRF token and a matching `Origin`, and the admin console cannot work inside another site's frame. *Action:* ask Emergent whether production can send `X-Frame-Options: DENY` (or `frame-ancestors 'none'`) on page responses.
2. **No two-step sign-in for business users yet** (it is mandatory for MAXIMUMOS staff). Planned.
3. **Lists over 10,000 rows** show the newest 10,000; totals are unaffected. Server-side paging comes with the redesign.
4. **Gemini free tier:** Google may use prompts to improve its products. The data sent is minimised and the Privacy Policy says which tier is in use. Recommendation: paid tier before launch.
5. **Erased data remains in encrypted backups** until they expire (at most 12 months); this is stated in the Privacy Policy.
6. **Database-level backups** are Emergent's responsibility; the app's own encrypted backups are an independent second copy.

## Added on 19 November 2026 (account safety and supply chain)

| Area | What was added |
|---|---|
| Passwords | Sign-up and reset also refuse passwords found in data breaches (Have I Been Pwned range API, k-anonymity: only 5 hash characters leave the server; skipped if the service is down). `lib/pwned.py` |
| Bots | Cloudflare Turnstile on sign-up, on when `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set; launch checklist item `bot_check`. `lib/turnstile.py` |
| Sign-in alerts | A device cookie (hash stored) recognises devices; a sign-in from a new one emails the person with device, address and time, and a single-use 24-hour "This wasn't me" link to set a new password (signs out every device and removes every passkey). Audited as `login.new_device`. `lib/devices.py` |
| Passkeys | WebAuthn via py_webauthn 3.0.1 (Duo Labs). Discoverable credentials, user verification required, attestation none, ES256/EdDSA/RS256. Challenges: 32 random bytes, single use, 5 minutes, stored hashed, a registration challenge bound to its user. Origin and RP ID checked against `PUBLIC_APP_URL` (+ `WEBAUTHN_ORIGINS`, https and same domain only). Signature counter regressions refused and audited. Adding needs the password and sends an email with the "This wasn't me" link; removing needs the password; at most 10 per person. A passkey sign-in counts as two factors and skips TOTP. The user handle is 32 random bytes, never the email or user id. Erased with the account; listed in the personal data export. `lib/passkeys.py`, 20 unit tests against a software authenticator, 27 end-to-end checks with Chrome's virtual authenticator. |
| Sessions | Sessions record device and address; Settings → Security lists them, with "Sign out" per device and "Sign out all others" (`GET /auth/sessions`, `POST /auth/sessions/sign-out`, own sessions only). |
| Supply chain | `frontend/package-lock.json`; deploys and CI use `npm ci`. Backend top-level packages pinned with `==`; the image installs `requirements-deploy.lock` with `--require-hashes`. Dependabot (`.github/dependabot.yml`). |
| Scanning | `.github/workflows/security.yml`: gitleaks over the whole history, `pip-audit` + `npm audit --omit=dev`, Bandit (medium+), on every push, pull request and weekly. At the time of adding: no keys found in history (pattern scan), 0 known vulnerabilities in shipped packages, Bandit 0 medium/high. |

Residual from the list above, unchanged: no outside penetration test yet; server hardening waits for the VPS. Passkeys are for business accounts; the admin console keeps password + authenticator code.

## How to repeat this review

`pip-audit -r backend/requirements.txt` (without the private `emergentintegrations` line), `npm audit --omit=dev`
(with a lockfile), the unit tests (`pytest -k unit`) and the `tscheck` tests against the preview, then read every new
endpoint's guard in the route list.
