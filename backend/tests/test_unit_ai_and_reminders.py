"""Unit tests for pure Phase 5 logic: Gemini adapter fallback, cost, routing, receivables rules
and the reminder-draft fact check. No server, database or network access is needed."""

from datetime import date

import httpx
import pytest

from lib.ai_provider import (
    AIConfig, AINotConfigured, AIRejected, AIUnavailable, build_request, estimate_cost_micros_inr,
    generate, parse_response, route_tier, thinking_config,
)
from lib.receivables import format_date, format_inr, reminder_candidates, resolved_status, summarise
from lib.reminder_drafts import draft_is_faithful, reminder_facts, template_reminder

TODAY = date(2026, 11, 12)
CONFIG = AIConfig(api_key='test-key', small_model='gemini-3.1-flash-lite', large_model='gemini-3.6-flash')


def _ok(text='Hello', prompt=120, out=30, thoughts=5):
    return httpx.Response(200, json={
        'candidates': [{'content': {'parts': [{'text': text}]}, 'finishReason': 'STOP'}],
        'usageMetadata': {'promptTokenCount': prompt, 'candidatesTokenCount': out, 'thoughtsTokenCount': thoughts},
    })


async def _no_sleep(_seconds):
    return None


def _transport(responses, seen):
    queue = list(responses)

    def handler(request: httpx.Request):
        seen.append(request)
        item = queue.pop(0)
        if isinstance(item, Exception):
            raise item
        return item
    return httpx.MockTransport(handler)


async def _run(responses, tier='small'):
    seen: list[httpx.Request] = []
    result = await generate(CONFIG, tier=tier, system='s', contents=[{'role': 'user', 'parts': [{'text': 'q'}]}],
                            max_output_tokens=100, transport=_transport(responses, seen), sleep=_no_sleep)
    return result, seen


# ---------- Gemini adapter ----------

async def test_success_uses_primary_model_and_sends_key_header():
    result, seen = await _run([_ok('Namaste')])
    assert result.text == 'Namaste' and result.model == 'gemini-3.1-flash-lite' and not result.fallback_used
    assert seen[0].headers['x-goog-api-key'] == 'test-key'
    assert seen[0].url.path.endswith('/models/gemini-3.1-flash-lite:generateContent')
    assert result.input_tokens == 120 and result.output_tokens == 35 and result.thought_tokens == 5


async def test_transient_error_retries_same_model_once():
    result, seen = await _run([httpx.Response(503), _ok()])
    assert result.attempts == 2 and not result.fallback_used
    assert [r.url.path.rsplit('/', 1)[1] for r in seen] == ['gemini-3.1-flash-lite:generateContent'] * 2


async def test_falls_back_to_other_model_after_retry():
    result, seen = await _run([httpx.Response(429), httpx.ReadTimeout('slow'), _ok('from large')])
    assert result.fallback_used and result.model == 'gemini-3.6-flash' and result.attempts == 3
    assert len(seen) == 3


async def test_timeout_moves_straight_to_the_other_model():
    result, seen = await _run([httpx.ReadTimeout('slow'), _ok('from large')])
    assert result.fallback_used and result.model == 'gemini-3.6-flash' and result.attempts == 2 and len(seen) == 2


async def test_overall_deadline_stops_before_starting_a_doomed_request():
    seen: list[httpx.Request] = []
    with pytest.raises(AIUnavailable):
        await generate(AIConfig(api_key='k', total_seconds=1.0), tier='small', system='s', contents=[], max_output_tokens=10,
                       transport=_transport([_ok()], seen), sleep=_no_sleep)
    assert seen == []


def test_ai_wait_defaults_keep_users_under_half_a_minute(monkeypatch):
    for key in ('AI_TIMEOUT_SECONDS', 'AI_TOTAL_SECONDS'):
        monkeypatch.delenv(key, raising=False)
    config = AIConfig.from_env()
    assert config.timeout_seconds <= 15 and config.total_seconds <= 25


async def test_missing_model_skips_straight_to_fallback():
    result, seen = await _run([httpx.Response(404), _ok()])
    assert result.fallback_used and len(seen) == 2


async def test_all_models_failing_raises_unavailable():
    with pytest.raises(AIUnavailable):
        await _run([httpx.Response(500), httpx.Response(502), httpx.ConnectError('down')])


async def test_permanent_rejection_is_not_retried():
    seen: list[httpx.Request] = []
    with pytest.raises(AIRejected):
        await generate(CONFIG, tier='small', system='s', contents=[], max_output_tokens=10,
                       transport=_transport([httpx.Response(400, json={'error': {'status': 'INVALID_ARGUMENT'}})], seen), sleep=_no_sleep)
    assert len(seen) == 1


async def test_unconfigured_key_never_calls_provider():
    with pytest.raises(AINotConfigured):
        await generate(AIConfig(api_key=None), tier='small', system='s', contents=[], max_output_tokens=10)


def test_parse_response_handles_blocks_and_thought_parts():
    assert parse_response({'promptFeedback': {'blockReason': 'SAFETY'}})[2] is True
    text, finish, blocked, *_ = parse_response({'candidates': [{'content': {'parts': [{'text': 'plan', 'thought': True}, {'text': 'Answer'}]}, 'finishReason': 'STOP'}]})
    assert (text, finish, blocked) == ('Answer', 'STOP', False)
    assert parse_response({'candidates': [{'content': {'parts': [{'text': 'x'}]}, 'finishReason': 'SAFETY'}]})[2] is True
    assert parse_response({'candidates': [{'content': {'parts': [{'text': 'partial'}]}, 'finishReason': 'MAX_TOKENS'}]})[2] is False


def test_thinking_config_and_request_shape():
    assert thinking_config('gemini-3.1-flash-lite', 'small') == {'thinkingLevel': 'MINIMAL'}
    assert thinking_config('gemini-3.6-flash', 'large') == {'thinkingLevel': 'MINIMAL'}
    assert thinking_config('gemini-2.5-flash-lite', 'small') == {'thinkingBudget': 0}
    body = build_request('gemini-3.6-flash', 'large', 'sys', [], 256)
    assert body['systemInstruction'] == {'parts': [{'text': 'sys'}]}
    assert body['generationConfig'] == {'maxOutputTokens': 256, 'thinkingConfig': {'thinkingLevel': 'MINIMAL'}}
    assert 'temperature' not in body['generationConfig']


def test_cost_estimate_in_micro_rupees():
    # 1,000 in + 500 out on 3.1 Flash-Lite at $0.25/$1.50 per 1M and ₹88/$ = $0.001 = ₹0.088.
    assert estimate_cost_micros_inr('gemini-3.1-flash-lite', 1000, 500, 88) == 88_000
    assert estimate_cost_micros_inr('unknown-model', 0, 0, 88) == 0


def test_model_routing():
    assert route_tier('draft', 'finance') == 'small'
    assert route_tier('chat', 'business', 'hi') == 'large'
    assert route_tier('chat', 'finance', 'Who owes me money?') == 'small'
    assert route_tier('chat', 'finance', 'Compare collections with expenses') == 'large'
    assert route_tier('chat', 'customer', 'x' * 300) == 'large'


# ---------- Receivables rules ----------

def _invoice(number, due, total=100_000, paid=0, status='sent', **extra):
    return {'id': number, 'number': number, 'customer_id': 'c1', 'customer_name': 'Acme', 'status': status, 'issue_date': '2026-10-01',
            'due_date': due, 'total_paise': total, 'paid_paise': paid, 'cgst_paise': 0, 'sgst_paise': 0, 'igst_paise': 0, **extra}


def test_format_inr_uses_indian_grouping():
    assert format_inr(0) == '₹0.00'
    assert format_inr(99_999) == '₹999.99'
    assert format_inr(12_345_678) == '₹1,23,456.78'
    assert format_inr(1_234_567_800) == '₹1,23,45,678.00'
    assert format_inr(-150_000) == '-₹1,500.00'
    assert format_date('2026-11-05') == '05/11/2026'


def test_status_and_queue_ordering():
    invoices = [
        _invoice('A', '2026-11-01'),                      # 11 days overdue
        _invoice('B', '2026-10-01', total=500_000),       # 42 days overdue
        _invoice('C', '2026-11-15'),                      # due in 3 days
        _invoice('D', '2026-12-30'),                      # outside window
        _invoice('E', '2026-10-01', status='draft'),      # drafts never chase
        _invoice('F', '2026-10-01', paid=100_000),        # fully paid
        _invoice('G', '2026-11-12', paid=40_000),         # partial, due today
    ]
    assert resolved_status(invoices[6], TODAY) == 'partial'
    rows = reminder_candidates(invoices, TODAY)
    assert [row['number'] for row in rows] == ['B', 'A', 'G', 'C']
    assert [row['bucket'] for row in rows] == ['overdue', 'overdue', 'due_soon', 'due_soon']
    assert rows[0]['days_overdue'] == 42 and rows[3]['days_overdue'] == -3


def test_summary_excludes_drafts():
    totals = summarise([_invoice('A', '2026-11-01', paid=25_000), _invoice('E', '2026-10-01', status='draft')],
                       [{'amount_paise': 10_000, 'gst_paise': 1_000}], TODAY)
    assert totals['billed_paise'] == 100_000 and totals['outstanding_paise'] == 75_000
    assert totals['overdue_paise'] == 75_000 and totals['net_cash_paise'] == 15_000


# ---------- Reminder drafts ----------

ITEM = {'customer_name': 'Pixel Kart', 'contact_person': 'Arjun Mehta', 'number': 'INV/2026-27/0007', 'balance_paise': 11_800_000,
        'total_paise': 11_800_000, 'due_date': '2026-11-01', 'days_overdue': 11}


def test_template_quotes_exact_facts():
    facts = reminder_facts(ITEM, 'Ananya Rao', 'Nimbus Studio')
    text = template_reminder(facts, 'friendly')
    assert text.startswith('Hi Arjun,')
    assert 'INV/2026-27/0007' in text and '₹1,18,000.00' in text and '01/11/2026' in text
    assert text.endswith('Ananya\nNimbus Studio')
    assert draft_is_faithful(text, facts)
    assert 'days overdue' in template_reminder(facts, 'firm')
    assert 'is due on' in template_reminder(reminder_facts({**ITEM, 'days_overdue': -3}, 'A', 'B'), 'friendly')


def test_fact_check_rejects_invented_or_missing_figures():
    facts = reminder_facts(ITEM, 'Ananya', 'Nimbus Studio')
    good = 'Hi Arjun, invoice INV/2026-27/0007 for ₹1,18,000.00 is overdue. Could you share a payment date?'
    assert draft_is_faithful(good, facts)
    assert draft_is_faithful(good.replace('₹1,18,000.00', 'Rs. 118000'), facts)
    assert not draft_is_faithful(good.replace('INV/2026-27/0007', 'your invoice'), facts)
    assert not draft_is_faithful(good.replace('₹1,18,000.00', '₹1,20,000.00'), facts)
    assert not draft_is_faithful(good + ' A late fee of ₹500 applies.', facts)
    assert not draft_is_faithful(good + ' Pay to [UPI ID].', facts)
    assert not draft_is_faithful('', facts)
