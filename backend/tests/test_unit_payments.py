"""Pure-logic tests for getting paid: UPI / bank detail checks, the UPI link, owner-chosen reminder
dates, gateway-fee arithmetic, plan entitlements and the Razorpay order signature. No database or network."""

import hashlib
import hmac
from datetime import date
from urllib.parse import parse_qs, urlsplit

import pytest

from lib.payment_rules import (STATE_NAMES, clean_account_number, clean_ifsc, clean_reminder_dates, clean_vpa, due_custom_dates, mask_account,
                               net_after_fees, rupees, upi_link)
from lib.plans import catalog, has_feature, minimum_plan
from lib.razorpay import RazorpayGateway


@pytest.mark.parametrize('raw,expected', [(' Nimbus@OKHDFCbank ', 'nimbus@okhdfcbank'), ('shop.kiran-1@ybl', 'shop.kiran-1@ybl'), ('9845012345@paytm', '9845012345@paytm')])
def test_upi_ids_are_normalised(raw, expected):
    assert clean_vpa(raw) == expected


@pytest.mark.parametrize('bad', ['', 'nimbus', '@okhdfc', 'a@b', 'nimbus@ok hdfc', 'nimbus@@okhdfc', 'javascript:alert(1)@x'])
def test_bad_upi_ids_are_rejected(bad):
    with pytest.raises(ValueError):
        clean_vpa(bad)


def test_bank_details_checks():
    assert clean_ifsc(' hdfc0001234 ') == 'HDFC0001234'
    assert clean_account_number('1234 5678-9012') == '123456789012'
    for bad in ('HDFC1001234', 'HDF0001234', ''):
        with pytest.raises(ValueError):
            clean_ifsc(bad)
    for bad in ('12345678', '1234567890123456789', '12ab5678901'):
        with pytest.raises(ValueError):
            clean_account_number(bad)
    assert mask_account('123456789012') == '••••9012' and mask_account('') == ''


def test_upi_link_has_exact_amount_and_encoded_text():
    link = upi_link('nimbus@okhdfcbank', 'Nimbus Pixel & Co', 4_500_050, 'Invoice INV/2026-27/0023')
    assert link.startswith('upi://pay?')
    query = parse_qs(urlsplit(link).query)
    assert query == {'pa': ['nimbus@okhdfcbank'], 'pn': ['Nimbus Pixel & Co'], 'am': ['45000.50'], 'cu': ['INR'], 'tn': ['Invoice INV/2026-27/0023']}
    assert '&Co' not in link  # the ampersand in the name is encoded, so it can't start a new parameter
    assert rupees(5) == '0.05' and rupees(100) == '1.00'


def test_owner_reminder_dates_are_cleaned_and_bounded():
    earliest, latest = date(2026, 11, 12), date(2027, 11, 12)
    assert clean_reminder_dates([date(2026, 12, 1), date(2026, 11, 20), date(2026, 12, 1)], earliest=earliest, latest=latest) == ['2026-11-20', '2026-12-01']
    assert clean_reminder_dates([], earliest=earliest, latest=latest) == []
    with pytest.raises(ValueError, match='on or after 12/11/2026'):
        clean_reminder_dates([date(2026, 11, 11)], earliest=earliest, latest=latest)
    with pytest.raises(ValueError, match='up to 5'):
        clean_reminder_dates([date(2026, 12, d) for d in range(1, 7)], earliest=earliest, latest=latest)
    with pytest.raises(ValueError):
        clean_reminder_dates([date(2028, 1, 1)], earliest=earliest, latest=latest)


def test_custom_dates_due_today_or_missed_in_last_two_days():
    dates = ['2026-11-10', '2026-11-12', '2026-11-15']
    assert due_custom_dates(dates, date(2026, 11, 12)) == ['2026-11-10', '2026-11-12']
    assert due_custom_dates(dates, date(2026, 11, 13)) == ['2026-11-12']
    assert due_custom_dates(dates, date(2026, 11, 20)) == []
    assert due_custom_dates([], date(2026, 11, 12)) == []


def test_gateway_fee_is_deducted_from_the_business_share():
    assert net_after_fees(118_000, 2_785) == 115_215
    with pytest.raises(ValueError):
        net_after_fees(100, 101)


def test_order_signature_matches_razorpay_formula():
    gw = RazorpayGateway({'RAZORPAY_KEY_ID': 'rzp_test_x', 'RAZORPAY_KEY_SECRET': 'secret', 'RAZORPAY_WEBHOOK_SECRET': 'w'})
    good = hmac.new(b'secret', b'order_ABC|pay_XYZ', hashlib.sha256).hexdigest()
    assert gw.order_signature_valid('order_ABC', 'pay_XYZ', good)
    assert not gw.order_signature_valid('order_ABC', 'pay_OTHER', good) and not gw.order_signature_valid('order_ABC', 'pay_XYZ', '')
    assert not gw.route_enabled  # Route stays off until RAZORPAY_ROUTE_ENABLED is set after Razorpay approves it
    assert RazorpayGateway({'RAZORPAY_KEY_ID': 'k', 'RAZORPAY_KEY_SECRET': 's', 'RAZORPAY_WEBHOOK_SECRET': 'w', 'RAZORPAY_ROUTE_ENABLED': 'true'}).route_enabled


def test_plans_for_getting_paid():
    assert all(has_feature(p, 'pay_page') for p in ('free', 'starter', 'professional', 'business'))  # UPI + "I've paid" for everyone
    assert minimum_plan('online_payments') == 'starter' and not has_feature('free', 'online_payments')
    free = next(p for p in catalog()['plans'] if p['key'] == 'free')
    assert any('Payment page for every invoice' in f for f in free['included'])


def test_state_names_cover_gst_codes():
    assert STATE_NAMES['29'] == 'Karnataka' and STATE_NAMES['27'] == 'Maharashtra' and len(STATE_NAMES) >= 36
