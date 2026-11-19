"""Who runs MAXIMUMOS, for the Privacy Policy, Terms, Refunds and Contact pages, plus consent records.

MAXIMUMOS is made by MAXIMUMLABS, a home-run startup that is not (yet) a registered company, so there is no
registered office and no street address is published. The founder's details below are the defaults; each can
be overridden in the server environment, for example after registering a company:
  PLATFORM_LEGAL_NAME      who the customer contracts with (default MAXIMUMLABS)
  PLATFORM_CONTACT_EMAIL   public contact email (default maximumlabs.in@gmail.com)
  PLATFORM_SUPPORT_HOURS   when messages are answered (default every day from 9 am to 11 pm IST)
  PLATFORM_CITY            city and state for the Terms' courts clause and "based in" (default Chennai, Tamil Nadu;
                           never a street address)
  PLATFORM_PHONE           optional public phone number
  GRIEVANCE_OFFICER_NAME   the named person who answers privacy requests (DPDP Act s.8(9), IT Rules 2011 r.5(9);
                           default Sarish Kumar, the founder)
  GRIEVANCE_OFFICER_EMAIL  where privacy requests go (default maximumlabs.support@gmail.com, kept apart from the
                           general contact email)
  PLATFORM_ADDRESS         optional full address; only printed on bills (needed with a GSTIN), never on the pages
LEGAL_VERSION changes whenever the wording of the Terms or Privacy Policy changes; sign-ups record which
version the person agreed to.
"""

import os

LEGAL_VERSION = '2026-11-19'  # passkeys, sign-in device alerts, leaked-password check and the sign-up bot check
EFFECTIVE_DATE = '19 November 2026'

DEFAULT_LEGAL_NAME = 'MAXIMUMLABS'
DEFAULT_CONTACT_EMAIL = 'maximumlabs.in@gmail.com'
DEFAULT_GRIEVANCE_OFFICER = 'Sarish Kumar'  # the founder; the IT Rules expect a named person
DEFAULT_GRIEVANCE_EMAIL = 'maximumlabs.support@gmail.com'  # privacy requests and DPDP complaints
DEFAULT_SUPPORT_HOURS = 'every day from 9 am to 11 pm IST'  # read mid-sentence: "We answer messages …"
DEFAULT_CITY = 'Chennai, Tamil Nadu'  # where the founder runs the business, so its courts can hear disputes
# What the pages need before launch; the launch checklist reports the missing ones by these labels.
REQUIRED = {'legal_name': 'legal name', 'contact_email': 'public contact email', 'city': 'city and state',
            'grievance_officer': "Grievance Officer's name"}


def details(env=os.environ) -> dict:
    get = lambda name: (env.get(name) or '').strip()  # noqa: E731
    contact = get('PLATFORM_CONTACT_EMAIL') or DEFAULT_CONTACT_EMAIL
    out = {
        'brand': get('EMAIL_FROM_NAME') or 'MAXIMUMOS',
        'legal_name': get('PLATFORM_LEGAL_NAME') or DEFAULT_LEGAL_NAME,
        'address': get('PLATFORM_ADDRESS'),
        'city': get('PLATFORM_CITY') or DEFAULT_CITY,
        'contact_email': contact,
        'support_hours': get('PLATFORM_SUPPORT_HOURS') or DEFAULT_SUPPORT_HOURS,
        'phone': get('PLATFORM_PHONE'),
        'grievance_officer': get('GRIEVANCE_OFFICER_NAME') or DEFAULT_GRIEVANCE_OFFICER,
        'grievance_email': get('GRIEVANCE_OFFICER_EMAIL') or DEFAULT_GRIEVANCE_EMAIL,
        'gstin': get('PLATFORM_GSTIN'),
        # Free Gemini tier: Google may use prompts to improve its products — the Privacy Policy says which applies.
        'ai_billing': 'paid' if get('GEMINI_BILLING').lower() == 'paid' else 'free',
        'version': LEGAL_VERSION,
        'effective_date': EFFECTIVE_DATE,
    }
    out['missing'] = [label for key, label in REQUIRED.items() if not out[key]]
    out['complete'] = not out['missing']
    return out


def consent_record(ip: str, at: str) -> dict:
    return {'kind': 'terms_privacy', 'version': LEGAL_VERSION, 'at': at, 'ip': ip}
