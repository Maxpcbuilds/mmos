"""Unit tests: passwords that meet the length/case/number rule but are among the first ones attackers try are
refused at sign-up, reset and change; ordinary strong passwords that merely contain a common word are fine."""

import pytest

from lib.common_passwords import is_common
from models.auth import check_password


@pytest.mark.parametrize('password', ['Password1', 'Password@123', 'Welcome@123', 'India@2026', 'Krishna123', 'Cricket2026!', 'Qwerty123',
                                      'Abcd1234', 'Admin@123', 'P@ssw0rd1', 'Maximumos1', 'Chennai123', 'Omsairam1', '1q2w3e4R'])
def test_common_passwords_are_refused(password):
    assert is_common(password)
    with pytest.raises(ValueError, match='attackers try'):
        check_password(password)


@pytest.mark.parametrize('password', ['KrishnaHardware9', 'MyCricketShop7', 'Tea-Stall-Murugan-42', 'Harness9Pass', 'Preview9Pass', 'Rv8!kqTz2m'])
def test_strong_passwords_with_a_common_word_inside_are_fine(password):
    assert not is_common(password)
    assert check_password(password) == password


def test_the_basic_rule_still_comes_first():
    with pytest.raises(ValueError, match='8\\+ characters'):
        check_password('short1A')
