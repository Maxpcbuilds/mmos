"""Unit tests: the language a user picks (English, Tamil, Malayalam, Hindi) — saved choice, validation and the AI
assistant's reply rules. Pure functions and models only — no server, database or network."""

import os

import pytest
from pydantic import ValidationError

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:1')  # lib.ai_context imports lib.db; nothing connects
os.environ.setdefault('DB_NAME', 'unit')
os.environ.setdefault('JWT_SECRET', 'unit-test-secret-value')

from lib import languages  # noqa: E402
from lib.ai_context import system_prompt  # noqa: E402
from models.auth import LanguageIn, RegisterIn, UserOut  # noqa: E402

CONTEXT = {'sections': [{'title': 'Business', 'facts': ['Name: Nimbus Pixel Studio']}], 'withheld': []}
SIGNUP = {'business_name': 'Nimbus', 'owner_name': 'Ananya R', 'email': 'a@nimbus.in', 'business_type': 'freelancer',
          'password': 'Preview9Pass', 'accept_terms': True}


def test_language_of_defaults_to_english():
    assert languages.language_of(None) == 'en'
    assert languages.language_of({}) == 'en'
    assert languages.language_of({'language': 'ta'}) == 'ta'
    assert languages.language_of({'language': 'fr'}) == 'en'  # an unknown stored value never breaks the assistant


def test_every_language_has_its_server_texts():
    for code in languages.LANGUAGES:
        assert languages.BLOCKED_REPLY[code] and languages.SHORTENED_NOTE[code]
        assert code in languages.NAMES
    for code in ('ta', 'ml', 'hi'):
        assert set(languages.SCREENS[code]) == set(languages.SCREENS['ta'])  # same screens named in every language


def test_english_prompt_is_unchanged():
    prompt = system_prompt('business', CONTEXT)
    assert prompt == system_prompt('business', CONTEXT, 'en')
    assert 'Always reply in' not in prompt


@pytest.mark.parametrize('code,name,screen', [('ta', 'Tamil (தமிழ்)', 'வாடிக்கையாளர்கள்'), ('ml', 'Malayalam (മലയാളം)', 'ഉപഭോക്താക്കൾ'), ('hi', 'Hindi (हिन्दी)', 'ग्राहक')])
def test_prompt_asks_for_the_users_language(code, name, screen):
    prompt = system_prompt('finance', CONTEXT, code)
    assert f'Always reply in {name}' in prompt
    assert f'"Customers" = "{screen}"' in prompt
    assert 'invoice numbers, GSTINs and customer names' in prompt
    # The rules sit with the other rules, before the business data, which stays last.
    assert prompt.index('Always reply in') < prompt.rindex('<business_data>')  # rindex: the rules mention the tag too
    assert prompt.rstrip().endswith('</business_data>')


def test_language_input_accepts_only_the_four_languages():
    assert LanguageIn(language='ml').language == 'ml'
    for bad in ('fr', 'TA', '', 'english'):
        with pytest.raises(ValidationError):
            LanguageIn(language=bad)
    with pytest.raises(ValidationError):
        LanguageIn(language='hi', extra='x')  # strict input: nothing else rides along


def test_signup_language_is_optional_and_checked():
    assert RegisterIn(**SIGNUP).language is None
    assert RegisterIn(**SIGNUP, language='hi').language == 'hi'
    with pytest.raises(ValidationError):
        RegisterIn(**SIGNUP, language='de')


def test_user_out_carries_the_saved_language():
    base = {'id': 'u1', 'name': 'Ananya', 'email': 'a@nimbus.in', 'role': 'owner', 'org_id': 'o1'}
    assert UserOut(**base).language is None
    assert UserOut(**base, language='ta').language == 'ta'
