# MAXIMUMOS runbook

How to launch, run and recover MAXIMUMOS. Written for the founder and for whoever helps run it later.
The **Admin console → Launch checklist** (`/admin/launch`) checks most of this automatically from the live
server; this file explains each item and what to do when something goes wrong.

Contents: [1 Going live](#1-going-live) · [2 Settings reference](#2-settings-reference) · [3 Razorpay](#3-going-live-with-razorpay) ·
[4 Email and DNS](#4-email-and-dns) · [5 Backups](#5-backups) · [6 Monitoring](#6-monitoring-and-alerts) ·
[7 Incidents and data breaches](#7-incidents-and-data-breaches) · [8 Privacy requests](#8-privacy-requests) ·
[9 Deploy and roll back](#9-deploy-and-roll-back) · [10 Rotating keys](#10-rotating-keys) · [11 Load testing](#11-load-testing) ·
[12 WhatsApp reminders](#12-whatsapp-reminders-meta)

---

## 1. Going live

Do these in order. Each one appears on the Launch checklist.

1. **Your own domain.** Connect it in Emergent (e.g. `app.maximumos.in`), then set `PUBLIC_APP_URL=https://app.maximumos.in`.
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

Set these in **Emergent → your app → Environment variables**, never in code or chat. 🔒 = secret.

| Setting | What it is |
|---|---|
| `PUBLIC_APP_URL` | `https://` address of the app. |
| `MONGO_URL` 🔒, `DB_NAME` | Database connection (set up by Emergent; must be a replica set). |
| `JWT_SECRET` 🔒 | Signs security tokens. ≥ 32 characters. Changing it signs everyone out. |
| `ADMIN_MFA_KEY` 🔒 | Encrypts admins' authenticator secrets. Changing it means admins re-enrol. |
| `USER_MFA_KEY` 🔒 | Encrypts business accounts' authenticator secrets (two-step sign-in). Changing it means they set it up again. |
| `PLATFORM_ADMIN_BOOTSTRAP_EMAIL` | First super admin; ignored once an admin exists. Remove after use. |
| `ADMIN_IP_ALLOWLIST` | Optional: comma-separated IPs/CIDRs allowed into `/admin`. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` 🔒, `RAZORPAY_WEBHOOK_SECRET` 🔒 | Payments (section 3). |
| `RAZORPAY_PLAN_STARTER`, `_PROFESSIONAL`, `_BUSINESS` | Razorpay plan ids (`plan_…`). |
| `EMERGENT_EMAIL_KEY` 🔒, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO` | Sending email through Emergent. Reply-to: where customer replies go. |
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

**How email is sent today:** through Emergent's email service, from Emergent's sending domain, with `EMAIL_FROM_NAME` (MAXIMUMOS) as the name and `EMAIL_REPLY_TO` for replies. So there are no sending records (DKIM) for your own domain to set up unless Emergent offers custom sending domains. Ask them; if they do, add the records they give you.

**Protect your own domain from spoofing.** Even if your domain sends no email, add these TXT records at your domain registrar so nobody can send mail pretending to be `…@maximumos.in`:

| Name | Value | When |
|---|---|---|
| `@` | `v=spf1 -all` | You send **no** email from the domain. |
| `@` | `v=spf1 include:zoho.in ~all` (Zoho) or `v=spf1 include:_spf.google.com ~all` (Google Workspace) | You use a mailbox provider for hello@ / support@. Use only one SPF record. |
| `_dmarc` | `v=DMARC1; p=quarantine; adkim=s; aspf=s; rua=mailto:dmarc@<your domain>` | Always. Start with `p=none` for two weeks if you use a mailbox provider, then `quarantine`. |

The Launch checklist looks these records up and turns green when it finds them.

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

Also ask Emergent whether the production database has its own automatic backups: a second, independent copy.

**Restoring** (from a computer with the repository and the backend settings in `backend/.env`):

```
python ops/restore_backup.py --list                     # what is in storage
python ops/restore_backup.py --latest --verify-only     # decrypt and count, touches nothing
python ops/restore_backup.py --latest                   # restore into a NEW database <DB_NAME>_restore_<time>
```

Restoring never writes into a database that already has data unless you add `--target-db <name> --replace`. To switch the live app to a restored copy: point `DB_NAME` at the restored database in Emergent and redeploy. Everyone signs in again, because sessions are not in backups. Once a quarter, restore the latest backup into a new database and open it with a test copy of the app: a real end-to-end drill.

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
| Background jobs | Server restarting or crashed → check Emergent logs; redeploy. |
| Email delivery | Emergent email credits or limit → check the Emergent dashboard. |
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

Contacts to keep handy: Emergent support, Razorpay support, your lawyer, your CA.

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

- **Before each deploy:** backend unit tests (`pytest -k unit`), frontend `npm run typecheck`, `npm run lint`, `npm run build`. After deploying to the preview, run the `tscheck` tests against it.
- **Deploy:** push to GitHub `main`, then deploy from Emergent. Watch System health for 10 minutes.
- **After the first deploy, check visitor addresses once.** Sign in, then open Settings → Security → recent activity (or the admin audit log) and compare the address shown with your real one (search "what is my IP"). If it shows a private address such as `10.x` or `172.x` for everyone, the sign-in limits are counting all visitors as one; ask Emergent how their proxy fills `X-Forwarded-For`. (Each account also has its own cap of 30 wrong passwords in 15 minutes from all addresses together, so faked addresses can't be used to guess passwords.)
- **Roll back:** in Emergent redeploy the previous version, or in Git revert the change and deploy again. Database changes are always additive (new fields and collections, never removed), so the previous version keeps working with the new data.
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
