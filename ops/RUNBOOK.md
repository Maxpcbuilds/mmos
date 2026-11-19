# MAXIMUMOS runbook

How to launch, run and recover MAXIMUMOS. Written for the founder and for whoever helps run it later.
The **Admin console → Launch checklist** (`/admin/launch`) checks most of this automatically from the live
server; this file explains each item and what to do when something goes wrong.

Contents: [1 Going live](#1-going-live) · [2 Settings reference](#2-settings-reference) · [3 Razorpay](#3-going-live-with-razorpay) ·
[4 Email and DNS](#4-email-and-dns) · [5 Backups](#5-backups) · [6 Monitoring](#6-monitoring-and-alerts) ·
[7 Incidents and data breaches](#7-incidents-and-data-breaches) · [8 Privacy requests](#8-privacy-requests) ·
[9 Deploy and roll back](#9-deploy-and-roll-back) · [10 Rotating keys](#10-rotating-keys) · [11 Load testing](#11-load-testing) ·
[12 WhatsApp reminders](#12-whatsapp-reminders-meta) · [13 Cloudflare](#13-cloudflare)

---

## 1. Going live

Do these in order. Each one appears on the Launch checklist.

1. **Your own domain and hosting.** `maximumos.site` (bought at Hostinger) runs on Cloudflare: set it up with section 13. `PUBLIC_APP_URL=https://maximumos.site` is already in `wrangler.jsonc` (top of the repo).
2. **Strong secrets.** `JWT_SECRET` (at least 32 random characters), plus `ADMIN_MFA_KEY`, `USER_MFA_KEY` and `WHATSAPP_TOKEN_KEY` (each its own long random string). Generate each with a password manager. Set the last three *before* anyone enrols an authenticator or connects WhatsApp; setting them later means everyone sets those up again.
3. **First admin.** Set `PLATFORM_ADMIN_BOOTSTRAP_EMAIL` to your verified account's email, open `/admin/login`, scan the QR code with an authenticator app, and **store the 8 recovery codes offline**. Then delete the setting.
4. **Your details** for the legal pages and bills. MAXIMUMLABS, the contact email `maximumlabs.in@gmail.com`, the Grievance Officer (Sarish Kumar) and their email `maximumlabs.support@gmail.com`, the support hours (every day, 9 am to 11 pm IST) and the city (Chennai, Tamil Nadu) are built in (`backend/lib/legal.py`), so nothing has to be set. Override `PLATFORM_LEGAL_NAME`, `PLATFORM_CONTACT_EMAIL`, `GRIEVANCE_OFFICER_NAME`, `GRIEVANCE_OFFICER_EMAIL`, `PLATFORM_SUPPORT_HOURS` or `PLATFORM_CITY` (city and state only, never a street address) only if they change (for example after registering a company). `PLATFORM_ADDRESS` is optional and printed only on bills. Check `/privacy`, `/terms`, `/refunds` and `/contact`: no amber “to be added” markers should be left.
5. **A lawyer reads** `/privacy`, `/terms` and `/refunds` (DPDP Act knowledge). No GST is charged while you have no GSTIN; ask your CA when you must register (services: above ₹20 lakh turnover a year).
6. **Razorpay live** (section 3).
7. **Backups** (section 5), then press **Back up now** and **Test restore** on System health.
8. **Monitoring** (section 6): an outside uptime monitor and `ALERT_EMAILS`.
9. **Email DNS** for your domain (section 4).
10. **AI:** `GEMINI_API_KEY` is set; switch on billing for the key and set `GEMINI_BILLING=paid` before real customers (faster, and Google does not use the data for training).
11. **Optional: WhatsApp reminders** (section 12). Plans and the app show WhatsApp only once it is set up.
12. **Final check:** Launch checklist shows **Ready to launch? Yes**, then register a real account on the live site, buy Starter with a real card or UPI, check that the bill email arrives, and refund yourself from the admin console.

---

## 2. Settings reference

Set these in **Cloudflare → Workers & Pages → maxlabs → Settings → Variables and secrets** (choose *Secret* for 🔒), never in code or chat, then deploy again (section 9) so the backend restarts with them. `PUBLIC_APP_URL`, `DB_NAME`, `EMAIL_FROM_NAME`, `EMAIL_FROM_ADDRESS` and `TRUST_FORWARDED_FOR` are already set in `wrangler.jsonc` (top of the repo); change those there. 🔒 = secret.

| Setting | What it is |
|---|---|
| `PUBLIC_APP_URL` | `https://` address of the app. |
| `MONGO_URL` 🔒, `DB_NAME` | Database connection: the `mongodb+srv://…` address from MongoDB Atlas (section 13), and the database name (`maximumos`). |
| `JWT_SECRET` 🔒 | Signs security tokens. ≥ 32 characters. Changing it signs everyone out. |
| `ADMIN_MFA_KEY` 🔒 | Encrypts admins' authenticator secrets. Changing it means admins re-enrol. |
| `USER_MFA_KEY` 🔒 | Encrypts business accounts' authenticator secrets (two-step sign-in). Changing it means they set it up again. |
| `PLATFORM_ADMIN_BOOTSTRAP_EMAIL` | First super admin; ignored once an admin exists. Remove after use. |
| `ADMIN_IP_ALLOWLIST` | Optional: comma-separated IPs/CIDRs allowed into `/admin`. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` 🔒, `RAZORPAY_WEBHOOK_SECRET` 🔒 | Payments (section 3). |
| `RAZORPAY_PLAN_STARTER`, `_PROFESSIONAL`, `_BUSINESS` | Razorpay plan ids (`plan_…`). |
| `RESEND_API_KEY` 🔒, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO` | Sending email through Resend from `no-reply@maximumos.site` (section 4). Reply-to: where customer replies go. (`EMERGENT_EMAIL_KEY` is used instead only when hosted on Emergent.) |
| `TRUST_FORWARDED_FOR` | `1` on Cloudflare: take the visitor's address from the header the Cloudflare program sets. Never set it on a server the public can reach directly. |
| `SUPPORT_INBOX_EMAIL` | Gets every new support ticket and reply. |
| `ALERT_EMAILS` | Comma-separated: who is emailed when something breaks (default: super admins). |
| `GEMINI_API_KEY` 🔒, `GEMINI_BILLING` (`free`/`paid`), `GEMINI_MODEL_SMALL`, `GEMINI_MODEL_LARGE` | AI assistant. |
| `AI_TIMEOUT_SECONDS` (12), `AI_TOTAL_SECONDS` (22) | How long the AI may take before “AI is busy”. |
| `BACKUP_KEY` 🔒, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID` 🔒, `BACKUP_S3_SECRET_ACCESS_KEY` 🔒, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_PREFIX` | Backups (section 5). |
| `PLATFORM_PHONE` (optional); overrides `PLATFORM_LEGAL_NAME`, `PLATFORM_CONTACT_EMAIL`, `GRIEVANCE_OFFICER_NAME`, `GRIEVANCE_OFFICER_EMAIL`, `PLATFORM_SUPPORT_HOURS`, `PLATFORM_CITY`; `PLATFORM_ADDRESS` (bills only) | Shown on legal pages and bills. |
| `PLATFORM_GSTIN`, `PLATFORM_STATE_CODE`, `PLATFORM_SAC` (998314) | When registered for GST: bills become tax invoices. |
| `PLATFORM_DOMAIN` | Optional: the domain to check SPF/DMARC on, if it differs from the app's. |
| `SCHEDULER_ENABLED` | `false` stops background jobs (only for a read-only copy). |
| `META_APP_ID`, `META_APP_SECRET` 🔒, `WHATSAPP_SIGNUP_CONFIG_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` 🔒 | WhatsApp reminders (section 12). Until all four are set, WhatsApp is hidden everywhere. |
| `WHATSAPP_TOKEN_KEY` 🔒, `META_GRAPH_VERSION` | Encrypts each business's WhatsApp connection (falls back to `JWT_SECRET`). Graph API version, default `v23.0`. |
| `CORS_ORIGINS` | Optional: extra comma-separated web addresses allowed to call the API (the app's own `PUBLIC_APP_URL` is always allowed). Leave empty in production. |
| `APP_TZ` | Time zone for "today" where no business is involved. Default `UTC`; business dates always use India time. |
| `AI_USD_INR` | Rupees per US dollar for the AI cost estimates in the admin console (default 88). |
| `RAZORPAY_ROUTE_ENABLED` | `true` only after Razorpay has enabled Route on the account (section 3, step 6). |
| `BACKUP_DIR` | Development and tests only: back up to a local folder instead of S3. Never set in production. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` 🔒 | Bot check on sign-up (Cloudflare Turnstile, free; section 14). Off until both are set. |
| `PWNED_PASSWORD_CHECK` | `off` stops checking new passwords against leaked-password lists (section 14). Leave unset in production. |
| `WEBAUTHN_RP_ID` | Passkeys: the domain they belong to. Leave unset: it is the host of `PUBLIC_APP_URL`. Set it to the parent domain (e.g. `maximumos.site`) only if the app moves to a subdomain and old passkeys must keep working. |
| `WEBAUTHN_ORIGINS` | Passkeys: other addresses the app is served from, comma-separated (e.g. `https://www.maximumos.site`). Each must be https and on the passkey domain; anything else is ignored and logged. |

---

## 3. Going live with Razorpay

1. In the Razorpay dashboard finish **KYC / account activation**. The legal pages must be live at your domain first; Razorpay checks them.
2. Switch the dashboard to **Live mode** → *Settings → API Keys* → generate keys. Put the key id and secret into `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`. **Never paste the secret into chat or email.**
3. *Subscriptions → Plans* (live mode): create three **monthly** plans for exactly the prices shown: Starter ₹299, Professional ₹599, Business ₹1,199 (no GST while `PLATFORM_GSTIN` is unset). Copy each `plan_…` id into `RAZORPAY_PLAN_*`. The admin launch checklist compares each plan's amount with the price. After GST registration, create new plans with 18% added (₹352.82 / ₹706.82 / ₹1,414.82) *before* setting `PLATFORM_GSTIN`.
4. *Settings → Webhooks* (live mode): add `https://<your domain>/api/v1/billing/webhooks/razorpay` with a new secret (put the same value in `RAZORPAY_WEBHOOK_SECRET`) and the events `subscription.*`, `payment.captured`, `order.paid`.
5. Redeploy, buy Starter yourself, and check the System health page says *Live keys · 1 webhook*.
6. Optional — **online payments for businesses** (Razorpay Route): ask Razorpay support to enable Route on your account before turning it on for customers.

---

## 4. Email and DNS

**How email is sent:** through Resend, from `no-reply@maximumos.site` (`EMAIL_FROM_ADDRESS`), with `EMAIL_FROM_NAME` (MAXIMUMOS) as the name, or "<business> via MAXIMUMOS" for reminders, and `EMAIL_REPLY_TO` for replies. If a send fails, the email waits in the queue and is retried.

**Set up Resend (once):**
1. resend.com → sign up → *Domains* → *Add domain* → `maximumos.site`.
2. Resend shows a few DNS records (DKIM, plus MX and SPF for its `send` subdomain). Add each one in Cloudflare → `maximumos.site` → *DNS* → *Records*, exactly as shown. If Resend offers to add them through Cloudflare for you, that works too.
3. Wait until Resend says *Verified*, then *API Keys* → *Create API key* with *Sending access* for `maximumos.site`. Put it in `RESEND_API_KEY` as a Secret (section 2).
4. Register a test account on the live site and check the verification email arrives, and is not in spam.

Resend's free plan has a daily limit (100 emails a day when this was written). Once reminders go to many customers, move to a paid plan before the limit starts holding emails back until the next day.

**Protect your domain from spoofing.** Add these in Cloudflare → *DNS* → *Records*, so nobody can send mail pretending to be `…@maximumos.site`. They work together with Resend's records: Resend signs every email for `maximumos.site`, so DMARC passes.

| Type and name | Value | When |
|---|---|---|
| TXT `@` | `v=spf1 -all` | Nothing sends email from the bare domain itself (Resend uses its own `send` subdomain). |
| TXT `@` | `v=spf1 include:zoho.in ~all` (Zoho) or `v=spf1 include:_spf.google.com ~all` (Google Workspace) | Instead of the line above, if you add mailboxes such as hello@maximumos.site. Use only one SPF record. |
| TXT `_dmarc` | `v=DMARC1; p=quarantine; adkim=s; aspf=s; rua=mailto:maximumlabs.support@gmail.com` | Always. Start with `p=none` for two weeks, check that real emails still arrive, then `quarantine`. |

The Launch checklist looks these records up and turns green when it finds them. `.site` addresses are more often treated as spam than `.com` or `.in`, so these records matter more than usual.

---

## 5. Backups

**What happens:** every night after 02:30 IST the server saves every business's data, encrypted with `BACKUP_KEY`, to your storage bucket. It keeps the last 14 daily copies plus one per month for a year. Every week it downloads the newest copy, decrypts it and checks every record (a restore test). Failures appear on System health and are emailed.

**Set up (Cloudflare R2: free up to 10 GB):**
1. Cloudflare dashboard → R2 → *Create bucket* (e.g. `maximumos-backups`). Keep it private.
2. R2 → *Manage API tokens* → *Create token* with **Object Read & Write** on that bucket only. Copy the access key id, secret and the S3 endpoint `https://<account-id>.r2.cloudflarestorage.com`.
3. Set `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION=auto`.
4. Set `BACKUP_KEY` to a new long random string (≥ 32 characters) **and save a copy in your password manager**. Without it, no backup can ever be restored.
5. Redeploy → System health → **Back up now**, then **Test restore**. Both should say *done*.

AWS S3 instead: a private bucket in `ap-south-1` (Mumbai), an IAM user limited to that bucket, `BACKUP_S3_REGION=ap-south-1`, and leave `BACKUP_S3_ENDPOINT` empty.

Also turn on MongoDB Atlas's own backups for the production database: a second, independent copy. The free M0 tier has none, so move to a tier with backups before real customers.

**Restoring** (from a computer with the repository and the backend settings in `backend/.env`):

```
python ops/restore_backup.py --list                     # what is in storage
python ops/restore_backup.py --latest --verify-only     # decrypt and count, touches nothing
python ops/restore_backup.py --latest                   # restore into a NEW database <DB_NAME>_restore_<time>
```

Restoring never writes into a database that already has data unless you add `--target-db <name> --replace`. To switch the live app to a restored copy: change `DB_NAME` in `wrangler.jsonc` (top of the repo) to the restored database and deploy (section 9). Everyone signs in again, because sessions are not in backups. Once a quarter, restore the latest backup into a new database and open it with a test copy of the app: a real end-to-end drill.

---

## 6. Monitoring and alerts

- **Inside the app:** System health (`/admin/health`) shows background jobs, email delivery, billing follow-ups, Razorpay, automations, payment transfers, API errors, backups and the last 20 server errors (each with the reference the customer saw). Every 5 minutes critical problems are emailed to `ALERT_EMAILS` (or the super admins): once when it starts, every 6 hours while it lasts, once when fixed.
- **Outside the app (required):** alerts are sent by the app itself, so if the whole site is down nobody is told. Create a free monitor at UptimeRobot (or Better Stack):
  - HTTP(s) monitor for `https://<your domain>/api/health/ready`, every 5 minutes.
  - Alert by email **and** the mobile app.
  - It answers 200 when the database and background jobs are fine, and 503 when not. The Launch checklist turns green once it has been checked.
- **When a customer reports an error**, ask for the *Reference* shown in the message and find it under *Recent server errors*, or search the backend logs for it.

What a red check means:

| Check | Usual cause → what to do |
|---|---|
| Background jobs | Server restarting or crashed, or the every-minute wake-up stopped → Cloudflare → Workers & Pages → maxlabs → *Logs* and *Containers*; deploy again. |
| Email delivery | Resend's daily or monthly limit, or the domain is no longer verified → check the Resend dashboard. |
| Billing follow-ups gave up | Razorpay refused a cancel or refund → open Revenue → failed tasks; do it by hand in Razorpay. |
| Online payment transfers | Route transfer failed → check Razorpay Route; contact Razorpay. |
| API errors ≥ 5% | A bug or the database → Recent server errors; roll back (section 9). |
| Database backups | Storage keys wrong or expired, or key changed → fix the settings, press Back up now. |

---

## 7. Incidents and data breaches

1. **Contain:** suspend affected businesses or disable accounts from the admin console. If needed, turn sign-ups off (Settings → Platform switches) and change any leaked key (section 10).
2. **Record:** what happened, when it started, what data and whose, what you did, with times. Keep this record.
3. **Tell the Data Protection Board of India and the people affected.** Under the DPDP Act and Rules a personal data breach must be reported to the Board without delay, with a detailed report within 72 hours, and each affected person must be told, in plain words, what happened, the likely consequences, what you are doing and what they should do. Check the current Rules and your lawyer's advice; the obligations are being phased in.
4. **Fix and review:** fix the cause, add a test for it, and write down what to do differently.

Contacts to keep handy: Cloudflare support, MongoDB Atlas support, Resend support, Razorpay support, your lawyer, your CA.

---

## 8. Privacy requests

Requests arrive as support tickets in the category **Privacy & my data** (or by email to the grievance address). Promise in the Privacy Policy: **confirm within 7 days, complete within 30**.

| Request | What to do |
|---|---|
| Access / a copy | They can do it themselves: Settings → Data & privacy → *Download my data* (owners: *Download business data*). Reply with those steps. |
| Correction | Most fields they can edit; otherwise open the business (with a reason) and help, or edit on request. |
| Erase a person | Admin → Users → **Erase…** (super admin, type their email). Refused while they are the only owner of an open business: close it first or ask them to make someone else owner. |
| Close a business | Admin → Businesses → the business → **Close & erase…** (type its name). Autopay is cancelled; customers, contact details, notes, AI chats, notifications and payment details are deleted; invoices, expenses and bills are kept until `retain_until` (8 years after that financial year), as tax law requires. |
| Withdraw consent | Same as erasure. |
| Customer of a business | Point them to that business (it decides about its customers' data); help the business respond. |

Reply on the ticket with what was done and what was kept and why. Both actions are in the admin audit log.

---

## 9. Deploy and roll back

- **Deploy:** every push to GitHub `main` deploys by itself. Cloudflare builds the website and the backend and publishes them (about 10 minutes; the first one is slower). Follow it in Cloudflare → Workers & Pages → maxlabs → *Deployments*. To deploy again without a new push (for example after changing a setting), open the latest build there and choose *Retry build*. Watch System health for 10 minutes after each deploy.
- **Checks:** GitHub runs them on the same push (GitHub → *Actions* → "Checks"): backend unit tests, website type check, lint and build, and the Cloudflare program's type check. The deploy doesn't wait for them, so if a commit gets a red cross, fix it or roll back straight away. The website build also type-checks, so a broken website stops its own deploy.
- **After the first deploy, check visitor addresses once.** Sign in, then open the admin audit log and compare the address shown with your real one (search "what is my IP"). If it shows a private address such as `10.x` or `172.x` for everyone, the sign-in limits are counting all visitors as one: check that `TRUST_FORWARDED_FOR` is `1`. (Each account also has its own cap of 30 wrong passwords in 15 minutes from all addresses together, so faked addresses can't be used to guess passwords.)
- **Roll back:** in Git revert the change and push; Cloudflare deploys the reverted version. Database changes are always additive (new fields and collections, never removed), so the previous version keeps working with the new data.
- Never test on production customers' businesses; use your own test business.

---

## 10. Rotating keys

| Key | Effect of changing it | Steps |
|---|---|---|
| `JWT_SECRET` | Everyone is signed out (security tokens become invalid). | Set new value → redeploy. |
| `ADMIN_MFA_KEY` | Admins must re-enrol their authenticator. Without it set, the authenticator key depends on `JWT_SECRET`, so rotating that does the same. | Set → redeploy → each admin signs in and scans a new QR. |
| `BACKUP_KEY` | Older backups need the **old** key to restore. | Keep the old key in your password manager with its dates → set new → *Back up now*. |
| Razorpay keys | None if done quickly. | Generate new keys in Razorpay → update both values → redeploy → revoke old keys. |
| `RAZORPAY_WEBHOOK_SECRET` | Webhooks fail until both sides match. | Change in Razorpay and here at the same time. |
| `WHATSAPP_TOKEN_KEY` | Every business must connect WhatsApp again; reminders go by email until they do. | Set → redeploy → tell businesses. |
| `META_APP_SECRET` | WhatsApp webhooks (delivery receipts, STOP replies) fail until both sides match. | Reset in Meta → update here → redeploy. |
| `GEMINI_API_KEY` | None. | Create a new key in Google AI Studio → set → redeploy → delete the old key. |
| Storage keys | Backups fail until updated. | New token → update → *Back up now* → delete the old token. |

Rotate immediately if a key may have been seen by anyone else, including pasted into a chat.

---

## 11. Load testing

`ops/loadtest.py` simulates many people using the dashboard at once (and, with `--write`, creating draft invoices). Run it against the **preview** with a **test account**, never production:

```
python ops/loadtest.py --base-url https://<preview host> --email test@… --password '…' --users 20 --seconds 60 --write
```

It prints the median, 95th percentile and slowest time per request type, and any errors. 429s with `--write` and many users are the rate limit (300 changes a minute per person) working, not failures.

---

## 12. WhatsApp reminders (Meta)

Businesses connect **their own** WhatsApp number from *Automations → WhatsApp reminders*; reminders then come from
that number. For this, MAXIMUMOS must be a **Meta Tech Provider**. Meta bills each business directly for its
messages, on the payment card it adds in Meta's sign-up; plans cap automatic WhatsApp reminders at 100 / 500 / 2,000
a month (Starter / Professional / Business) so nobody gets a surprise bill.

Meta changes these screens often: follow Meta's current *WhatsApp Cloud API → Embedded Signup* and *Tech Provider*
guides, using the steps below as the checklist.

1. **Business verification.** In Meta Business Suite (business.facebook.com), verify the MAXIMUMOS business with your
   company documents and verify your domain.
2. **App.** At developers.facebook.com create an app of type *Business* and add the **WhatsApp** product.
   *App settings → Basic*: put the App ID in `META_APP_ID` and the App secret in `META_APP_SECRET`. **Never paste the
   secret into chat or email.**
3. **Tech Provider + App Review.** Complete Meta's Tech Provider onboarding and request advanced access to
   `whatsapp_business_management` and `whatsapp_business_messaging`. Meta asks for a screen recording: connecting a
   number in Automations and a reminder arriving on a phone.
4. **Embedded Signup.** *Facebook Login for Business → Configurations*: create one from the WhatsApp Embedded Signup
   template and put its Configuration ID in `WHATSAPP_SIGNUP_CONFIG_ID`. Add your domain to the allowed domains for
   the JavaScript SDK.
5. **Webhooks.** *WhatsApp → Configuration*: callback URL `https://<your domain>/api/v1/whatsapp/webhook`, verify
   token = a long random string you also put in `WHATSAPP_WEBHOOK_VERIFY_TOKEN`. Subscribe to the fields `messages`
   and `message_template_status_update`.
6. **Keys.** Set `WHATSAPP_TOKEN_KEY` to another long random string, switch the app to **Live**, and redeploy.
7. **Test with your own number:** connect it in Automations (*Use my WhatsApp Business app number* keeps the app
   working on that phone), wait until the panel says *Meta approved your reminder message* (minutes to a day), tick
   *agreed to WhatsApp messages* on a test customer with your personal mobile, switch on WhatsApp in *Payment
   reminders*, and check the next 9:00 AM run (the delivery log shows Sent → Delivered → Read).

What the app does on its own: submits the reminder template (`mx_payment_reminder_v1`, Utility, English) to each
business's WhatsApp account when it connects; sends only to customers marked as agreed; turns WhatsApp off for a
customer who replies STOP; removes a reminder from the invoice history if Meta reports it undelivered; and asks the
owner to reconnect if Meta stops accepting the connection.

---

## 13. Cloudflare

> **Status, 17 Nov 2026.** Cloudflare's free plan serves the website only, because Cloudflare Containers need a card and the founder pays by UPI. The backend is moving to a Hostinger VPS. Until `BACKEND_URL` is set, the website works, the legal pages and prices come from a saved copy (`cloudflare/src/opening-soon.json`), and sign-up and sign-in answer "open soon". The container parts below (Workers Paid, the every-minute wake-up, the backend settings in Cloudflare) no longer apply; this section will be rewritten with the VPS setup.

**How it runs (container plan, not in use).** One Cloudflare Worker named `maxlabs` (settings in `wrangler.jsonc` at the top of the repo, code in `cloudflare/`), connected to the GitHub repository `Maxpcbuilds/maxlabs`, serves the website, passes `/api` to the backend, and wakes the backend every minute so the reminders, emails, billing follow-ups, alerts and backups keep running. The backend is the Python server in a Cloudflare Container, built from `backend/Dockerfile`. The database is MongoDB Atlas; email goes through Resend (section 4); backups go to Cloudflare R2 (section 5).

**Cost:** the Workers Paid plan, $5 a month, plus about $7 a month for the backend running all day (1 GiB memory). Atlas, Resend and R2 start free.

**One-time setup.** Keys and passwords go only into Cloudflare, GitHub and your password manager, never into chat or email.

1. **Domain.** Cloudflare → *Add a domain* → `maximumos.site` → *Free* plan. Then Hostinger hPanel → *Domains* → `maximumos.site` → *DNS / Nameservers* → *Change nameservers* → custom nameservers → paste Cloudflare's two. (If DNSSEC is on at Hostinger, turn it off first.) Cloudflare emails you when the domain is *Active*, usually within a few hours.
2. **Workers Paid.** Cloudflare → *Workers & Pages* → *Plans* → *Workers Paid*. Containers need it.
3. **Database.** cloud.mongodb.com → create a project → *Create cluster* → AWS, region **Mumbai (ap-south-1)**. M0 (free) is fine to start; before real customers move to a tier with backups (section 5).
   - *Database Access* → add a database user with a long generated password, role *Read and write to any database*.
   - *Network Access* → *Add IP address* → `0.0.0.0/0`. Cloudflare's servers have no fixed address; the long password and the encrypted connection protect the database.
   - *Connect* → *Drivers* → copy the `mongodb+srv://…` address and put the user's password into it. This is `MONGO_URL`.
4. **Email.** Resend, section 4.
5. **Build settings.** Cloudflare → *Workers & Pages* → `maxlabs` → *Settings* → *Build* (the repository `Maxpcbuilds/maxlabs`, branch `main`, is already connected). Keep Cloudflare's defaults:
   - *Root directory*: empty (the top of the repo)
   - *Build command*: empty
   - *Deploy command*: `npx wrangler deploy`
   - *Non-production branch deploy command*: `npx wrangler versions upload`

   `npx wrangler deploy` finds `wrangler.jsonc` at the top of the repo, and its `build` step makes the website and installs the Cloudflare program's packages. If `wrangler.jsonc` is ever moved out of the top folder, Cloudflare guesses instead and publishes the website's source files.
6. **First deploy.** Push to `main`, or open the latest build under *Deployments* and choose *Retry build*. Afterwards the site is at https://maximumos.site and the `workers.dev` address is switched off. The website works after this; the backend can't start until step 7.
7. **Settings.** Cloudflare → *Workers & Pages* → `maxlabs` → *Settings* → *Variables and secrets*. Add as **Secret**: `MONGO_URL`, `JWT_SECRET`, `ADMIN_MFA_KEY`, `USER_MFA_KEY`, `WHATSAPP_TOKEN_KEY`, `RESEND_API_KEY`, `GEMINI_API_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `BACKUP_KEY`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`. Add as **Text**: `PLATFORM_ADMIN_BOOTSTRAP_EMAIL`, `RAZORPAY_KEY_ID`, `RAZORPAY_PLAN_STARTER`, `RAZORPAY_PLAN_PROFESSIONAL`, `RAZORPAY_PLAN_BUSINESS`, `EMAIL_REPLY_TO`, `SUPPORT_INBOX_EMAIL`, `ALERT_EMAILS`, `GEMINI_BILLING`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`. (What each one is: section 2.) Then deploy again (*Deployments* → latest build → *Retry build*) so the backend starts with them.
8. **www (optional).** Cloudflare → `maximumos.site` → *DNS* → add record type `AAAA`, name `www`, address `100::`, proxied. Then *Rules* → *Redirect Rules* → create from the template *Redirect from WWW to root*.
9. **Check.** Open https://maximumos.site, register, and check the verification email arrives. Then set up the first admin (section 1, step 3), open the Launch checklist and System health, and do the visitor-address check (section 9).

**Speed.** After the first deploy, open a few app pages. They should feel as quick as the preview on this laptop. Cloudflare picks where the backend runs and can't be pinned to India. If pages are slow because it runs far from the Mumbai database, move only the backend to a server in Mumbai and set `BACKEND_URL` to its address: the website, domain and wake-up stay on Cloudflare, and no app code changes.

**Logs.** Cloudflare → *Workers & Pages* → `maxlabs` → *Logs* (requests and the wake-up) and *Containers* (the backend's own output and restarts).

**Changing a setting.** Edit it in *Variables and secrets* (or in `wrangler.jsonc` (top of the repo) for the five set there, then push), then deploy again (*Deployments* → latest build → *Retry build*) so the backend restarts with it.

---

## 14. Security checks

**What runs by itself**

| Where | What | When |
|---|---|---|
| GitHub → Actions → **Security** | gitleaks reads the whole git history for keys and passwords; `npm audit` and `pip-audit` look for known vulnerabilities in the packages the website, the Cloudflare program and the server use; Bandit looks for risky Python patterns. | Every push to `main`, every pull request, and Mondays 09:00 IST. |
| GitHub → Pull requests (Dependabot) | One pull request a week per area with package updates; security fixes come at once. | Mondays. |
| Sign-up and password reset | Passwords on our common list, or found in a data breach (Have I Been Pwned, checked without sending the password), are refused. | Always. |
| Sign-up | Cloudflare Turnstile bot check. | When both Turnstile keys are set. |
| Every sign-in | A sign-in from a device the account hasn't used before emails the person, with a "This wasn't me" button (a 24-hour link to choose a new password, which signs out every device and removes every passkey). | Always. |
| Settings → Security | Each person sees their signed-in devices and can sign any of them out. | Always. |
| Settings → Security → Passkeys | People can add passkeys (fingerprint, face or screen lock) after typing their password; adding one emails them with the same "This wasn't me" button. A passkey sign-in skips the 6-digit two-step code, because the passkey already checks the device and the person. Removing one needs the password. | Always. |

**Passkeys**
- They work only on the address in `PUBLIC_APP_URL` (plus `WEBAUTHN_ORIGINS`). Changing the app's domain makes existing passkeys stop working: people sign in with their password and add a new passkey. Plan a domain change with `WEBAUTHN_RP_ID` set to the shared parent domain.
- Someone lost their phone: they sign in with their password on another device, then remove that phone's passkey in Settings → Security. If they think someone else has it, "Forgot password" and then removing the passkey is enough; the "This wasn't me" button in a sign-in or passkey email does both at once.
- A refused passkey shows in the business's Recent activity as a failed sign-in with the reason, e.g. "may have been copied: its counter went backwards". That one means the device reported an older signature count than before: ask the person to remove that passkey and add it again.

**When Security turns red**
1. Open the failed run (GitHub → Actions → Security) and read which job failed.
2. *leaked-keys*: the log shows the file and commit, with the secret hidden. Treat that key as public: make a new one at its provider, put the new one in the server settings (section 2), delete the old one at the provider (section 10). Removing the line from the code is not enough, because the old commit still has it. If it is not a real key (a test value), add a narrow rule to `.gitleaks.toml` and say why in a comment.
3. *vulnerable-packages*: the log names the package and the fixed version. Update it (Dependabot usually has a pull request ready), then for the backend rebuild the lock (below).
4. *backend-code*: the log shows the line. Fix it, or, if Bandit is wrong, add `# nosec <rule id>` on that line with the reason.

**Updating backend packages**
1. Change the version in **both** `backend/requirements-deploy.txt` and `backend/requirements.txt` (or merge Dependabot's pull request, which does this).
2. Rebuild the lock, which lists every package the server installs with its checksum. Install `uv` once (`pip install uv`), then from `backend/`:
   `uv pip compile requirements-deploy.txt --universal --python-version 3.14 --generate-hashes --no-header -o requirements-deploy.lock`
   and put back the three comment lines at the top of the old file.
3. Run the backend unit tests. `test_server_image_installs_the_hashed_lock_and_it_matches_the_package_list` fails until the lock matches.

The website and the Cloudflare program use `package-lock.json`; `npm install <package>@<version>` in that folder updates it. Deploys and CI install with `npm ci`, which uses exactly the locked versions.

**Turning on the sign-up bot check (free)**
1. Cloudflare dashboard → **Turnstile** → **Add widget**. Name: MAXIMUMOS sign-up. Hostnames: `maximumos.site` (and any other address the app is served from). Widget mode: **Managed**. No card is needed.
2. Copy the **Site key** into `TURNSTILE_SITE_KEY` and the **Secret key** into `TURNSTILE_SECRET_KEY` (secret) in the server settings (section 2), then deploy again.
3. Open `/register` in a private window: the check runs quietly as you fill the form. Admin console → Launch checklist shows "Bot check on sign-up" as done.
