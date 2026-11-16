"""Passwords too common to allow, checked offline (no password ever leaves the server).

Our rules (8+ characters, upper and lower case, a number) still let through the passwords people reach for first:
"Password1", "Welcome@123", "India@2026", "Krishna123". Attackers try exactly these first, so sign-up, password
reset and password change refuse them. Two checks:
- the whole password (lower-cased) is on a short list of known common passwords;
- or it is a common word followed only by digits and symbols ("Cricket@123", "Qwerty2026!").
A common word inside a longer password ("KrishnaHardware9", "MyCricketShop7") is fine.
"""

import re

COMMON = frozenset({
    'password1', 'password12', 'password123', 'password1234', 'passw0rd', 'passw0rd1', 'p@ssw0rd', 'p@ssw0rd1', 'p@ssword1',
    'welcome1', 'welcome12', 'welcome123', 'welcome1234', 'qwerty12', 'qwerty123', 'qwerty1234', 'qwertyuiop1', 'asdfgh123',
    'abc12345', 'abcd1234', 'abcde123', 'abcdef12', 'abcdef123', 'a1b2c3d4', 'aa123456', 'aa112233', 'zxcvbnm1', 'zxcvbnm123',
    'admin123', 'admin1234', 'administrator1', 'test1234', 'test12345', 'pass1234', 'pass12345', 'login123', 'user1234',
    'iloveyou1', 'iloveyou12', 'letmein1', 'letmein123', 'changeme1', 'changeme123', 'trustno1', 'master123', 'monkey123',
    'sunshine1', 'football1', 'baseball1', 'dragon123', 'princess1', 'shadow123', 'superman1', 'batman123', 'starwars1',
    'hello123', 'hello1234', 'india123', 'india1234', 'india@123', 'mumbai123', 'chennai123', 'delhi123', 'kolkata123',
    'bangalore1', 'hyderabad1', 'cricket123', 'krishna123', 'ganesh123', 'sairam123', 'omsairam1', 'jaishriram1',
    'maximumos1', 'maximumos123', 'maximumlabs1', 'company123', 'business1', 'business123', 'office123', 'summer2026',
    'winter2026', 'january2026', 'november2026', 'december2026', 'qazwsx123', '1qaz2wsx', '1q2w3e4r', '1q2w3e4r5t',
    'zaq12wsx', 'q1w2e3r4', 'q1w2e3r4t5', '12345678a', '123456789a', 'a12345678', '1234567890a', 'aa12345678',
})

# Common first words: the password is one of these followed only by digits and/or symbols.
WORDS = frozenset({
    'password', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'welcome', 'qwerty', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'zxcvbnm',
    'admin', 'administrator', 'root', 'test', 'tester', 'pass', 'login', 'user', 'guest', 'default', 'secret', 'changeme',
    'letmein', 'iloveyou', 'master', 'monkey', 'dragon', 'sunshine', 'princess', 'shadow', 'superman', 'batman', 'football',
    'baseball', 'cricket', 'hello', 'india', 'bharat', 'hindustan', 'mumbai', 'chennai', 'delhi', 'kolkata', 'bangalore',
    'bengaluru', 'hyderabad', 'pune', 'krishna', 'ganesh', 'ganesha', 'sairam', 'omsairam', 'jaishriram', 'shiva', 'murugan',
    'lakshmi', 'durga', 'jesus', 'allah', 'summer', 'winter', 'spring', 'monday', 'sunday', 'january', 'november',
    'december', 'company', 'business', 'office', 'account', 'maximumos', 'maximumlabs', 'abcd', 'abcde', 'abcdef', 'abc',
})
_TAIL = re.compile(r'^([a-z@]+?)[\d!@#$%^&*()_+\-=.,?~ ]+$')


def is_common(password: str) -> bool:
    lowered = password.strip().lower()
    if lowered in COMMON:
        return True
    match = _TAIL.match(lowered)
    return bool(match and match.group(1) in WORDS)
