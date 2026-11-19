"""Launch checklist for the admin console (blueprint §16): what is set up for going live, checked from the
real configuration and data rather than ticked by hand. Nothing here changes anything.

Each item: done | todo (must be fixed before launch) | recommended | manual (only a person can confirm) | info.
Secret values are never returned — only whether they are set and well-formed.
"""

import os
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

import httpx

from lib import backups, legal, platform_config, razorpay
from lib import plans as plan_catalog
from lib.ai_provider import AIConfig
from lib.db import db
from lib.receivables import format_inr

PREVIEW_HOSTS = ('emergentagent.com', 'emergent.host', 'workers.dev', 'localhost', 'testserver')
_dns_cache: dict[str, tuple[float, list[str]]] = {}


def _item(key: str, group: str, label: str, status: str, detail: str, fix: str = '') -> dict:
    return {'key': key, 'group': group, 'label': label, 'status': status, 'detail': detail, 'fix': fix}


def app_host(env=os.environ) -> str:
    return (urlsplit(env.get('PUBLIC_APP_URL', '')).hostname or '').lower()


def own_domain(env=os.environ) -> str | None:
    """The business's own domain for email-spoofing checks: PLATFORM_DOMAIN, else the app's host without www./app."""
    explicit = (env.get('PLATFORM_DOMAIN') or '').strip().lower()
    if explicit:
        return explicit
    host = app_host(env)
    if not host or any(host == h or host.endswith('.' + h) for h in PREVIEW_HOSTS):
        return None
    for sub in ('www.', 'app.'):
        if host.startswith(sub):
            return host[len(sub):]
    return host


async def dns_txt(name: str) -> list[str] | None:
    """TXT records via DNS-over-HTTPS (Cloudflare), cached 10 minutes. None when the lookup itself failed."""
    cached = _dns_cache.get(name)
    if cached and time.monotonic() - cached[0] < 600:
        return cached[1]
    try:
        async with httpx.AsyncClient(timeout=4) as client:
            resp = await client.get('https://cloudflare-dns.com/dns-query', params={'name': name, 'type': 'TXT'}, headers={'accept': 'application/dns-json'})
        resp.raise_for_status()
        records = [a.get('data', '').replace('" "', '').strip('"') for a in resp.json().get('Answer', []) if a.get('type') == 16]
    except Exception:  # noqa: BLE001 - a failed lookup is reported as "could not check", never as an error page
        return None
    _dns_cache[name] = (time.monotonic(), records)
    return records


async def plan_amounts(gw, env=os.environ) -> dict:
    """Razorpay charges what its plan says, not what our pricing page says, so each plan's amount must match
    the price (plus GST only once PLATFORM_GSTIN is set)."""
    wrong, unchecked, expected = [], [], {}
    for key in plan_catalog.PAID_PLANS:
        name = plan_catalog.plan(key)['name']
        expected[key] = plan_catalog.price_with_gst_paise(plan_catalog.plan(key)['price_inr'], env)
        try:
            amount = int(((await gw.fetch_plan(gw.plan_ids[key])).get('item') or {}).get('amount') or 0)
        except (razorpay.GatewayError, ValueError, TypeError):
            unchecked.append(name)
            continue
        if amount != expected[key]:
            wrong.append(f'{name} charges {format_inr(amount)} but the price is {format_inr(expected[key])}')
    label = 'Razorpay plan amounts match the prices'
    if wrong:
        amounts = ', '.join(format_inr(v) for v in expected.values())
        return _item('razorpay_amounts', 'Payments', label, 'todo', '; '.join(wrong) + '.',
                     f"Razorpay plans can't be edited. Create new monthly plans for {amounts} and replace the RAZORPAY_PLAN_… ids.")
    if unchecked:
        return _item('razorpay_amounts', 'Payments', label, 'recommended', f"Couldn't read {', '.join(unchecked)} from Razorpay.",
                     'Check that the RAZORPAY_PLAN_… ids belong to the same Razorpay account and mode as the keys.')
    return _item('razorpay_amounts', 'Payments', label, 'done', 'Every plan charges exactly the price shown.')


async def checklist(now: datetime | None = None, env=os.environ) -> dict:
    now = now or datetime.now(timezone.utc)
    items: list[dict] = []

    # ---- site
    host = app_host(env)
    preview = not host or any(host == h or host.endswith('.' + h) for h in PREVIEW_HOSTS)
    items.append(_item('domain', 'Website', 'Your own web address', 'todo' if preview else 'done',
                       f'The app runs at {host or "(PUBLIC_APP_URL not set)"}.',
                       'Add your domain (maximumos.site) to Cloudflare, then set PUBLIC_APP_URL to https://<that domain> (ops/RUNBOOK.md → Cloudflare).' if preview else ''))
    beat = await db.system_status.find_one({'_id': 'scheduler'}) or {}
    last = datetime.fromisoformat(beat['last_run_at']) if beat.get('last_run_at') else None
    jobs_ok = bool(last and now - last < timedelta(minutes=15))
    items.append(_item('scheduler', 'Website', 'Background jobs running', 'done' if jobs_ok else 'todo',
                       'Reminders, emails, billing follow-ups, alerts and backups run every minute.' if jobs_ok else 'The scheduler has not run in the last 15 minutes.',
                       '' if jobs_ok else 'Check that SCHEDULER_ENABLED is not "false" and look at the backend logs.'))

    # ---- security
    jwt_len = len(env.get('JWT_SECRET') or '')
    items.append(_item('jwt_secret', 'Security', 'Strong server secret (JWT_SECRET)', 'done' if jwt_len >= 32 else 'todo',
                       f'{jwt_len} characters.' if jwt_len else 'Not set.',
                       '' if jwt_len >= 32 else 'Set JWT_SECRET to a random string of at least 32 characters (changing it signs everyone out).'))
    items.append(_item('mfa_key', 'Security', 'Separate key for admin authenticator secrets (ADMIN_MFA_KEY)', 'done' if env.get('ADMIN_MFA_KEY') else 'recommended',
                       'Set.' if env.get('ADMIN_MFA_KEY') else 'Not set: derived from JWT_SECRET instead.',
                       '' if env.get('ADMIN_MFA_KEY') else 'Set ADMIN_MFA_KEY to a long random string before admins enrol (setting it later means re-enrolling).'))
    own_keys = [name for name in ('USER_MFA_KEY', 'WHATSAPP_TOKEN_KEY') if not (env.get(name) or '').strip()]
    items.append(_item('secret_keys', 'Security', "Separate keys for owners' two-step sign-in and WhatsApp tokens", 'recommended' if own_keys else 'done',
                       ('Not set: ' + ', '.join(own_keys) + ' (derived from JWT_SECRET instead).') if own_keys else 'Both are set.',
                       ('Set each to its own long random string before launch. Setting them later means owners re-enrol two-step sign-in '
                        'and reconnect WhatsApp.') if own_keys else ''))
    bot_check = bool((env.get('TURNSTILE_SITE_KEY') or '').strip() and (env.get('TURNSTILE_SECRET_KEY') or '').strip())
    items.append(_item('bot_check', 'Security', 'Bot check on sign-up (Cloudflare Turnstile)', 'done' if bot_check else 'recommended',
                       'On.' if bot_check else 'Off: sign-up is protected by rate limits only.',
                       '' if bot_check else 'Free: Cloudflare → Turnstile → Add widget, then set TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY (ops/RUNBOOK.md section 14).'))
    supers = await db.platform_admins.count_documents({'role': 'super_admin', 'active': True, 'mfa_enabled': True})
    items.append(_item('admins', 'Security', 'A super admin with an authenticator', 'done' if supers else 'todo',
                       f'{supers} super admin(s) with two-step sign-in.' if supers else 'No super admin has finished authenticator setup.',
                       '' if supers else 'Set PLATFORM_ADMIN_BOOTSTRAP_EMAIL to your verified account email, then sign in at /admin/login and scan the QR code.'))
    if env.get('PLATFORM_ADMIN_BOOTSTRAP_EMAIL') and supers:
        items.append(_item('bootstrap', 'Security', 'Remove the first-admin setting', 'recommended', 'PLATFORM_ADMIN_BOOTSTRAP_EMAIL is still set.',
                           'It is ignored once an admin exists, but you can delete it from the environment now.'))

    # ---- payments
    gw = razorpay.gateway()
    live = gw.configured and gw.key_id.startswith('rzp_live_')
    items.append(_item('razorpay_keys', 'Payments', 'Razorpay live keys', 'done' if live else 'todo',
                       'Live keys are set.' if live else 'Test keys are set — no real money moves.' if gw.configured else 'Razorpay keys are not set.',
                       '' if live else 'After Razorpay approves your KYC, create live API keys and set RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET (ops/RUNBOOK.md → Going live with Razorpay).'))
    plans = [p for p in ('STARTER', 'PROFESSIONAL', 'BUSINESS') if not (env.get(f'RAZORPAY_PLAN_{p}') or '').strip()]
    items.append(_item('razorpay_plans', 'Payments', 'Razorpay plans for each paid plan', 'todo' if plans else 'done',
                       ('Missing: ' + ', '.join(f'RAZORPAY_PLAN_{p}' for p in plans)) if plans else 'Starter, Professional and Business plan ids are set.',
                       'Create the three monthly plans in Razorpay (live mode) and paste their plan_… ids.' if plans else ''))
    if gw.configured and not plans and hasattr(gw, 'fetch_plan'):
        items.append(await plan_amounts(gw, env))
    events = await db.billing_events.count_documents({'received_at': {'$gte': now - timedelta(days=30)}})
    hook = bool((env.get('RAZORPAY_WEBHOOK_SECRET') or '').strip())
    items.append(_item('razorpay_webhook', 'Payments', 'Razorpay webhook', 'done' if hook and events else 'todo' if not hook else 'recommended',
                       f'{events} webhook(s) received in 30 days.' if hook else 'RAZORPAY_WEBHOOK_SECRET is not set.',
                       '' if hook and events else f'In Razorpay → Webhooks add https://{host}/api/v1/billing/webhooks/razorpay with events subscription.*, payment.captured and order.paid, and the same secret.'))
    gstin = (env.get('PLATFORM_GSTIN') or '').strip()
    items.append(_item('gst', 'Payments', 'GST registration on subscription bills', 'done' if gstin else 'info',
                       '18% GST is added to plan prices and tax invoices carry your GSTIN.' if gstin else 'No GSTIN: no GST is charged, and customers get payment receipts.',
                       '' if gstin else 'When you register for GST, first create Razorpay plans that include 18% GST, then set PLATFORM_GSTIN, PLATFORM_STATE_CODE and PLATFORM_ADDRESS.'))

    # ---- email
    sent = await db.notifications.count_documents({'channel': 'email', 'status': 'sent', 'created_at': {'$gte': (now - timedelta(days=7)).isoformat()}})
    resend = bool(env.get('RESEND_API_KEY') and env.get('EMAIL_FROM_ADDRESS'))
    if not resend and not env.get('EMERGENT_EMAIL_KEY'):
        items.append(_item('email', 'Email', 'Emails are being delivered', 'todo', 'No email service is set up, so no email can be sent.',
                           'Set RESEND_API_KEY and EMAIL_FROM_ADDRESS (ops/RUNBOOK.md → Email and DNS).'))
    else:
        items.append(_item('email', 'Email', 'Emails are being delivered', 'done' if sent else 'recommended',
                           f'{sent} email(s) sent in the last 7 days' + (f' from {env["EMAIL_FROM_ADDRESS"]}.' if resend else '.'),
                           '' if sent else 'Register a test account and check that the verification email arrives.'))
    domain = own_domain(env)
    if not domain:
        items.append(_item('dns', 'Email', 'Anti-spoofing records for your domain (SPF, DMARC)', 'manual', 'Checked once your own domain is connected.',
                           'Add the TXT records in ops/RUNBOOK.md → Email and DNS.'))
    else:
        spf, dmarc = await dns_txt(domain), await dns_txt(f'_dmarc.{domain}')
        has_spf = spf is not None and any(r.lower().startswith('v=spf1') for r in spf)
        has_dmarc = dmarc is not None and any(r.lower().startswith('v=dmarc1') for r in dmarc)
        if spf is None or dmarc is None:
            items.append(_item('dns', 'Email', f'Anti-spoofing records for {domain}', 'manual', 'Could not look up DNS right now.', 'Try again later.'))
        else:
            missing = [n for n, ok in (('SPF', has_spf), ('DMARC', has_dmarc)) if not ok]
            items.append(_item('dns', 'Email', f'Anti-spoofing records for {domain}', 'todo' if missing else 'done',
                               ('Missing: ' + ', '.join(missing)) if missing else 'SPF and DMARC records found.',
                               'Add the TXT records in ops/RUNBOOK.md → Email and DNS, so nobody can send email pretending to be you.' if missing else ''))

    # ---- data safety
    status = backups.config_status(env)
    last_ok = await db.backup_runs.find_one({'kind': 'backup', 'status': 'done'}, sort=[('started_at', -1)])
    drill = await db.backup_runs.find_one({'kind': 'drill', 'status': 'done'}, sort=[('started_at', -1)])
    if not status['configured']:
        items.append(_item('backups', 'Data safety', 'Daily encrypted backups', 'todo', '; '.join(status['problems']) + '.',
                           'Create a storage bucket (Cloudflare R2 or AWS S3), then set BACKUP_KEY and BACKUP_S3_* (ops/RUNBOOK.md → Backups).'))
    else:
        items.append(_item('backups', 'Data safety', 'Daily encrypted backups', 'done' if last_ok else 'todo',
                           f'Saving to {status["where"]}. ' + (f'Last backup {last_ok["finished_at"][:16].replace("T", " ")} UTC.' if last_ok else 'No backup has finished yet.'),
                           '' if last_ok else 'Use “Back up now” on System health.'))
        items.append(_item('restore_drill', 'Data safety', 'A backup was test-restored', 'done' if drill else 'todo',
                           f'Last restore test {drill["finished_at"][:10]}.' if drill else 'No restore test yet.', '' if drill else 'Use “Test restore” on System health.'))
    items.append(_item('backup_key_offline', 'Data safety', 'BACKUP_KEY copied somewhere safe offline', 'manual',
                       'Without this key no backup can be restored.', 'Store it in a password manager that is not on this server.'))
    items.append(_item('db_backups_provider', 'Data safety', 'Hosting database backups', 'manual',
                       'Turn on MongoDB Atlas backups for the production database (a second, independent copy). The free M0 tier has none.'))

    # ---- monitoring
    alert_to = [e for e in (env.get('ALERT_EMAILS') or '').split(',') if '@' in e]
    items.append(_item('alerts', 'Monitoring', 'Problem alerts by email', 'done' if alert_to or supers else 'todo',
                       f'Alerts go to {len(alert_to)} address(es) in ALERT_EMAILS.' if alert_to else 'Alerts go to the super admins.' if supers else 'Nobody would be told.',
                       '' if alert_to or supers else 'Set ALERT_EMAILS (comma-separated).'))
    probe = await db.system_status.find_one({'_id': 'uptime_probe'}) or {}
    probed = probe.get('last_at') and now - datetime.fromisoformat(probe['last_at']) < timedelta(hours=1)
    items.append(_item('uptime', 'Monitoring', 'Outside uptime monitor', 'done' if probed else 'todo',
                       'Something checked /api/health/ready in the last hour.' if probed else 'Nothing outside has checked the site recently.',
                       '' if probed else f'Create a free monitor (e.g. UptimeRobot) for https://{host}/api/health/ready every 5 minutes, alerting your phone and email.'))

    # ---- legal
    missing_legal = legal.details(env)['missing']
    items.append(_item('legal_details', 'Legal', 'Your details on the legal pages', 'todo' if missing_legal else 'done',
                       ('Missing: ' + ', '.join(missing_legal)) if missing_legal else 'Privacy, Terms, Refunds and Contact pages show your details.',
                       'MAXIMUMLABS, its contact and grievance emails, Sarish Kumar as Grievance Officer, the support hours and '
                       'Chennai, Tamil Nadu are built in; set the missing ones with PLATFORM_LEGAL_NAME, PLATFORM_CONTACT_EMAIL, '
                       'GRIEVANCE_OFFICER_NAME, GRIEVANCE_OFFICER_EMAIL, PLATFORM_SUPPORT_HOURS, PLATFORM_CITY (never a street address). '
                       'Optional: PLATFORM_PHONE.' if missing_legal else ''))
    items.append(_item('legal_review', 'Legal', 'A lawyer has read the Privacy Policy and Terms', 'manual',
                       'The pages are a careful starting point, not legal advice.', 'Ask a lawyer familiar with the DPDP Act to review /privacy, /terms and /refunds.'))

    # ---- AI
    ai = AIConfig.from_env()
    cfg = await platform_config.get()
    items.append(_item('ai_key', 'AI', 'AI assistant key', 'done' if ai.configured else 'todo', 'GEMINI_API_KEY is set.' if ai.configured else 'GEMINI_API_KEY is not set.',
                       '' if ai.configured else 'Create a key in Google AI Studio and set GEMINI_API_KEY.'))
    items.append(_item('ai_paid', 'AI', 'Paid AI tier (faster, data not used for training)', 'done' if ai.billing == 'paid' else 'recommended',
                       'GEMINI_BILLING=paid.' if ai.billing == 'paid' else 'Free tier: slower at busy times and Google may use prompts to improve its products.',
                       '' if ai.billing == 'paid' else 'Turn on billing for the key in Google AI Studio, then set GEMINI_BILLING=paid.'))
    items.append(_item('signups', 'Website', 'New sign-ups', 'info', 'Open.' if cfg['signups_open'] else 'Paused in Settings → Platform switches.'))

    todo = sum(1 for i in items if i['status'] == 'todo')
    return {'as_of': now.isoformat(), 'ready': todo == 0, 'todo': todo,
            'recommended': sum(1 for i in items if i['status'] == 'recommended'), 'manual': sum(1 for i in items if i['status'] == 'manual'), 'items': items}
