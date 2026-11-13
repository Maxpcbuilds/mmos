"""Pure rules for getting paid: UPI / bank detail checks, the UPI payment link, reminder dates and
gateway-fee arithmetic. No database, network or settings, so it is unit-tested directly.
"""

import re
from datetime import date, timedelta
from urllib.parse import quote

VPA_RE = re.compile(r'^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$')
IFSC_RE = re.compile(r'^[A-Z]{4}0[A-Z0-9]{6}$')
ACCOUNT_RE = re.compile(r'^[0-9]{9,18}$')
PAN_RE = re.compile(r'^[A-Z]{5}[0-9]{4}[A-Z]$')
PIN_RE = re.compile(r'^[1-9][0-9]{5}$')
MAX_REMINDER_DATES = 5

# GST state code -> name as Razorpay expects it in addresses (upper case).
STATE_NAMES = {
    '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
    '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland',
    '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
    '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu',
    '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
    '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
}


def clean_vpa(value: str) -> str:
    vpa = (value or '').strip().lower()
    if not VPA_RE.match(vpa):
        raise ValueError('Enter a UPI ID like yourbusiness@okhdfcbank')
    return vpa


def clean_ifsc(value: str) -> str:
    ifsc = (value or '').strip().upper()
    if not IFSC_RE.match(ifsc):
        raise ValueError('Enter an 11-character IFSC like HDFC0001234')
    return ifsc


def clean_account_number(value: str) -> str:
    number = re.sub(r'[\s-]', '', value or '')
    if not ACCOUNT_RE.match(number):
        raise ValueError('Enter the account number (9 to 18 digits)')
    return number


def mask_account(number: str) -> str:
    return f'{"•" * 4}{number[-4:]}' if number else ''


def rupees(paise: int) -> str:
    """Amount for a UPI link: rupees with exactly two decimals, no grouping."""
    return f'{paise // 100}.{paise % 100:02d}'


def upi_link(vpa: str, payee: str, amount_paise: int, note: str) -> str:
    """NPCI UPI deep link. Opening it on a phone shows the customer's UPI apps with the amount filled in."""
    params = [('pa', vpa), ('pn', payee[:50]), ('am', rupees(amount_paise)), ('cu', 'INR'), ('tn', note[:50])]
    return 'upi://pay?' + '&'.join(f'{key}={quote(value, safe="@.")}' for key, value in params)


def clean_reminder_dates(values: list[date], *, earliest: date, latest: date) -> list[str]:
    """Owner-chosen reminder dates: unique, sorted, within [earliest, latest], at most MAX_REMINDER_DATES."""
    unique = sorted(set(values))
    if len(unique) > MAX_REMINDER_DATES:
        raise ValueError(f'Choose up to {MAX_REMINDER_DATES} reminder dates')
    for day in unique:
        if day < earliest:
            raise ValueError(f'Reminder dates must be on or after {earliest.strftime("%d/%m/%Y")}')
        if day > latest:
            raise ValueError(f'Reminder dates must be on or before {latest.strftime("%d/%m/%Y")}')
    return [d.isoformat() for d in unique]


def due_custom_dates(reminder_dates: list[str], run_date: date, catch_up_days: int = 2) -> list[str]:
    """Owner-chosen dates that the run on `run_date` should send (today, or missed in the last `catch_up_days`)."""
    lo = (run_date - timedelta(days=catch_up_days)).isoformat()
    return [d for d in sorted(reminder_dates or []) if lo <= d <= run_date.isoformat()]


def net_after_fees(amount_paise: int, fee_paise: int) -> int:
    """What the business receives from an online payment: the gateway fee (GST included) is deducted."""
    if fee_paise < 0 or fee_paise > amount_paise:
        raise ValueError('Gateway fee out of range')
    return amount_paise - fee_paise
