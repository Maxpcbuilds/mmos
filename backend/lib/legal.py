"""Who MAXIMUMOS is, for the Privacy Policy, Terms, Refunds and Contact pages, plus consent records.

The company details come from the server environment so they are set once and shown everywhere:
PLATFORM_LEGAL_NAME, PLATFORM_ADDRESS, PLATFORM_CONTACT_EMAIL, PLATFORM_PHONE (optional),
GRIEVANCE_OFFICER_NAME, GRIEVANCE_OFFICER_EMAIL (defaults to the contact email), PLATFORM_GSTIN (optional).
LEGAL_VERSION changes whenever the wording of the Terms or Privacy Policy changes; sign-ups record which
version the person agreed to.
"""

import os

LEGAL_VERSION = '2026-11-14'
EFFECTIVE_DATE = '14 November 2026'


def details(env=os.environ) -> dict:
    get = lambda name: (env.get(name) or '').strip()  # noqa: E731
    contact = get('PLATFORM_CONTACT_EMAIL') or get('SUPPORT_INBOX_EMAIL')
    out = {
        'brand': get('EMAIL_FROM_NAME') or 'MAXIMUMOS',
        'legal_name': get('PLATFORM_LEGAL_NAME'),
        'address': get('PLATFORM_ADDRESS'),
        'contact_email': contact,
        'phone': get('PLATFORM_PHONE'),
        'grievance_officer': get('GRIEVANCE_OFFICER_NAME'),
        'grievance_email': get('GRIEVANCE_OFFICER_EMAIL') or contact,
        'gstin': get('PLATFORM_GSTIN'),
        # Free Gemini tier: Google may use prompts to improve its products — the Privacy Policy says which applies.
        'ai_billing': 'paid' if get('GEMINI_BILLING').lower() == 'paid' else 'free',
        'version': LEGAL_VERSION,
        'effective_date': EFFECTIVE_DATE,
    }
    out['complete'] = all(out[k] for k in ('legal_name', 'address', 'contact_email', 'grievance_officer'))
    return out


def consent_record(ip: str, at: str) -> dict:
    return {'kind': 'terms_privacy', 'version': LEGAL_VERSION, 'at': at, 'ip': ip}
