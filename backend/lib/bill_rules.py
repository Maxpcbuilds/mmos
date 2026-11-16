"""Bills MAXIMUMOS issues to its subscribers. Pure and unit-tested; money is integer paise.

Without a GSTIN, MAXIMUMOS charges no GST (₹299 is ₹299) and each charge gets a plain payment receipt with
no tax lines. Once PLATFORM_GSTIN is set, 18% GST is added (₹299 + 18% = ₹352.82) and each charge gets a GST
tax invoice: taxable value + CGST/SGST (buyer in the same state) or IGST. Refunds get a credit note
(or a refund receipt). Bill numbers follow Rule 46: at most 16 characters, unique per financial year,
with a separate series for each document type.
"""

from datetime import date

GST_RATE_PCT = 18
NUMBER_MAX_CHARS = 16
PREFIXES = {('invoice', True): 'MX', ('invoice', False): 'MR', ('credit_note', True): 'MC', ('credit_note', False): 'RF'}
TITLES = {('invoice', True): 'Tax invoice', ('invoice', False): 'Payment receipt', ('credit_note', True): 'Credit note', ('credit_note', False): 'Refund receipt'}


def financial_year(day: date) -> str:
    start = day.year if day.month >= 4 else day.year - 1
    return f'{start}-{str(start + 1)[-2:]}'


def series(kind: str, tax_invoice: bool) -> str:
    return PREFIXES[(kind, tax_invoice)]


def bill_number(kind: str, tax_invoice: bool, fy: str, sequence: int) -> str:
    number = f'{series(kind, tax_invoice)}/{fy}/{sequence:05d}'
    if len(number) > NUMBER_MAX_CHARS:
        raise ValueError('Bill number series is full for this financial year')
    return number


def title(kind: str, tax_invoice: bool) -> str:
    return TITLES[(kind, tax_invoice)]


def split_inclusive(total_paise: int, rate_pct: int = GST_RATE_PCT) -> tuple[int, int]:
    """(taxable value, tax) for a GST-inclusive amount, rounded to the nearest paisa."""
    taxable = (total_paise * 100 + (100 + rate_pct) // 2) // (100 + rate_pct)
    return taxable, total_paise - taxable


def tax_lines(total_paise: int, *, registered: bool, seller_state: str, buyer_state: str) -> dict:
    """Tax breakdown of a GST-inclusive charge. Place of supply is the buyer's state when known
    (from its GSTIN or address), otherwise the seller's own state."""
    if not registered:
        return {'taxable_paise': total_paise, 'cgst_paise': 0, 'sgst_paise': 0, 'igst_paise': 0, 'intra_state': True, 'rate_pct': 0}
    taxable, tax = split_inclusive(total_paise)
    intra = (buyer_state or seller_state) == seller_state
    cgst = tax // 2 if intra else 0
    return {'taxable_paise': taxable, 'cgst_paise': cgst, 'sgst_paise': tax - cgst if intra else 0, 'igst_paise': 0 if intra else tax,
            'intra_state': intra, 'rate_pct': GST_RATE_PCT}


def proportional_tax(original: dict, amount_paise: int) -> dict:
    """A credit note's tax lines: the original bill's split, scaled to the refunded amount."""
    total = original['total_paise']
    if not total:
        return {'taxable_paise': amount_paise, 'cgst_paise': 0, 'sgst_paise': 0, 'igst_paise': 0, 'intra_state': True, 'rate_pct': 0}
    cgst = original['cgst_paise'] * amount_paise // total
    sgst = original['sgst_paise'] * amount_paise // total
    igst = original['igst_paise'] * amount_paise // total
    return {'taxable_paise': amount_paise - cgst - sgst - igst, 'cgst_paise': cgst, 'sgst_paise': sgst, 'igst_paise': igst,
            'intra_state': original['intra_state'], 'rate_pct': original['rate_pct']}


_ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
         'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
_TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']


def _below_hundred(n: int) -> str:
    if n < 20:
        return _ONES[n]
    return _TENS[n // 10] + (f'-{_ONES[n % 10]}' if n % 10 else '')


def _below_thousand(n: int) -> str:
    hundreds, rest = divmod(n, 100)
    parts = [f'{_ONES[hundreds]} Hundred'] if hundreds else []
    if rest:
        parts.append(_below_hundred(rest))
    return ' '.join(parts)


def _indian_words(n: int) -> str:
    if n == 0:
        return 'Zero'
    parts = []
    for size, name in ((10_000_000, 'Crore'), (100_000, 'Lakh'), (1000, 'Thousand')):
        if n >= size:
            count, n = divmod(n, size)
            parts.append(f'{_indian_words(count) if count >= 100 else _below_hundred(count)} {name}')
    if n:
        parts.append(_below_thousand(n))
    return ' '.join(parts)


def amount_in_words(paise: int) -> str:
    """₹352.82 -> 'Rupees Three Hundred Fifty-Two and Eighty-Two Paise Only' (Indian numbering)."""
    rupees, fraction = divmod(abs(paise), 100)
    words = f'Rupees {_indian_words(rupees)}'
    if fraction:
        words += f' and {_below_hundred(fraction)} Paise'
    return words + ' Only'
