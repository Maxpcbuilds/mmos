"""Languages a person can use MAXIMUMOS in (Nov 2026): English, Tamil, Malayalam and Hindi.

The screens are translated in the browser (frontend/src/locales). The server only needs the choice itself, saved on the
user, so it follows them to every device, and the few texts it writes for them: the AI assistant's replies.
"""
from typing import Literal, Optional

Language = Literal['en', 'ta', 'ml', 'hi']
LANGUAGES: tuple[str, ...] = ('en', 'ta', 'ml', 'hi')
DEFAULT_LANGUAGE = 'en'

# English name, then the name in its own script: the model gets both so it can't mix up Tamil and Malayalam.
NAMES = {'en': 'English', 'ta': 'Tamil (தமிழ்)', 'ml': 'Malayalam (മലയാളം)', 'hi': 'Hindi (हिन्दी)'}

# The app's own labels in each language (must match frontend/src/locales), so the assistant can point to a screen by the
# name the user actually sees in the menu.
SCREENS = {
    'ta': {'Overview': 'மேலோட்டம்', 'AI Assistant': 'AI உதவியாளர்', 'Customers': 'வாடிக்கையாளர்கள்', 'Finance': 'நிதி',
           'Sales Analytics': 'விற்பனை பகுப்பாய்வு', 'Automations': 'தானியங்கிகள்', 'Reports': 'அறிக்கைகள்', 'Settings': 'அமைப்புகள்',
           'Plan & billing': 'திட்டம் & கட்டணம்'},
    'ml': {'Overview': 'അവലോകനം', 'AI Assistant': 'AI സഹായി', 'Customers': 'ഉപഭോക്താക്കൾ', 'Finance': 'ധനകാര്യം',
           'Sales Analytics': 'വിൽപ്പന വിശകലനം', 'Automations': 'ഓട്ടോമേഷൻ', 'Reports': 'റിപ്പോർട്ടുകൾ', 'Settings': 'ക്രമീകരണങ്ങൾ',
           'Plan & billing': 'പ്ലാൻ & ബില്ലിംഗ്'},
    'hi': {'Overview': 'सारांश', 'AI Assistant': 'AI सहायक', 'Customers': 'ग्राहक', 'Finance': 'वित्त',
           'Sales Analytics': 'बिक्री विश्लेषण', 'Automations': 'ऑटोमेशन', 'Reports': 'रिपोर्ट', 'Settings': 'सेटिंग्स',
           'Plan & billing': 'प्लान और बिलिंग'},
}

# Replies the server writes itself instead of the model.
BLOCKED_REPLY = {
    'en': "I can't help with that request. Try rephrasing it, or ask about your invoices, payments, customers or follow-ups.",
    'ta': 'இந்தக் கோரிக்கைக்கு என்னால் உதவ முடியாது. வேறு விதமாகக் கேளுங்கள், அல்லது உங்கள் இன்வாய்ஸ்கள், பேமெண்ட்கள், வாடிக்கையாளர்கள் அல்லது ஃபாலோ-அப்கள் பற்றிக் கேளுங்கள்.',
    'ml': 'ഈ അഭ്യർത്ഥനയിൽ എനിക്ക് സഹായിക്കാനാവില്ല. മറ്റൊരു രീതിയിൽ ചോദിക്കൂ, അല്ലെങ്കിൽ നിങ്ങളുടെ ഇൻവോയ്‌സുകൾ, പേയ്‌മെന്റുകൾ, ഉപഭോക്താക്കൾ, ഫോളോ-അപ്പുകൾ എന്നിവയെക്കുറിച്ച് ചോദിക്കൂ.',
    'hi': 'इस अनुरोध में मदद करना संभव नहीं है। इसे दूसरे तरीके से पूछें, या अपने इनवॉइस, पेमेंट, ग्राहकों या फ़ॉलो-अप के बारे में पूछें।',
}
SHORTENED_NOTE = {
    'en': '_(Answer shortened — ask me to continue.)_',
    'ta': '_(பதில் சுருக்கப்பட்டது — தொடரச் சொல்லுங்கள்.)_',
    'ml': '_(മറുപടി ചുരുക്കി — തുടരാൻ പറയൂ.)_',
    'hi': '_(जवाब छोटा किया गया — आगे जारी रखने को कहें।)_',
}


def language_of(user: Optional[dict]) -> str:
    """The user's saved language, or English when they never chose one (or the stored value is unknown)."""
    value = (user or {}).get('language')
    return value if value in LANGUAGES else DEFAULT_LANGUAGE


def reply_rules(language: str) -> str:
    """Extra system-prompt rules so the assistant answers in the user's language. Empty for English."""
    if language not in SCREENS:
        return ''
    screens = ', '.join(f'"{en}" = "{local}"' for en, local in SCREENS[language].items())
    return (
        f'- Always reply in {NAMES[language]}, even if the question is in English, using simple everyday words a small-business '
        'owner would use. Common business words people say in English (GST, GSTIN, UPI, invoice, payment) may stay in English.\n'
        '- Keep these exactly as written in <business_data>: ₹ amounts, numbers, dates, invoice numbers, GSTINs and customer names. '
        'Use digits 0-9.\n'
        f'- When you name an app screen, use the name the user sees: {screens}.'
    )
