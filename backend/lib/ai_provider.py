"""Google Gemini adapter: model routing, retry + fallback, response parsing and cost estimates.

Pure transport logic with no database access so it can be unit-tested with a mock transport.
Limits, metering and tenant context live in lib/ai_gateway.py and lib/ai_context.py.
The API key is read from the server environment only and is never logged or returned.
"""

import asyncio
import logging
import os
import re
import time
from dataclasses import dataclass
from typing import Awaitable, Callable, Literal, Optional

import httpx

logger = logging.getLogger(__name__)

GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
DEFAULT_SMALL_MODEL = 'gemini-3.1-flash-lite'
DEFAULT_LARGE_MODEL = 'gemini-3.5-flash'  # 3.6-flash timed out (>90 s) on the free tier, Nov 2026
Tier = Literal['small', 'large']

# Estimated paid-tier list prices in USD per 1M tokens: (input, output incl. thinking).
# On the free tier Google bills nothing; these figures show what usage would cost on a paid key.
PRICES_USD_PER_MILLION: dict[str, tuple[float, float]] = {
    'gemini-3.8-flash': (0.75, 3.75),
    'gemini-3.6-flash': (0.75, 3.75),
    'gemini-3.5-flash-lite': (0.30, 2.50),
    'gemini-3.1-flash-lite': (0.25, 1.50),
    'gemini-2.5-flash': (0.30, 2.50),
    'gemini-2.5-flash-lite': (0.10, 0.40),
}
UNKNOWN_MODEL_PRICE = (0.75, 3.75)

RETRYABLE_STATUS = frozenset({429, 500, 502, 503, 504})
MIN_ATTEMPT_SECONDS = 2.0  # don't start a request that has almost no time left
_ANALYSIS_HINT = re.compile(r'\b(compare|comparison|why|plan|strategy|forecast|analy[sz]e|trend|explain|prioriti[sz]e)\b', re.I)


class AIError(Exception):
    """Base class for AI failures the router turns into friendly messages."""


class AINotConfigured(AIError):
    pass


class AIUnavailable(AIError):
    """Every model timed out, was rate-limited or returned a server error."""


class AIRejected(AIError):
    """The provider refused the request permanently (bad key, bad request, permission)."""


@dataclass(frozen=True)
class AIConfig:
    api_key: Optional[str]
    small_model: str = DEFAULT_SMALL_MODEL
    large_model: str = DEFAULT_LARGE_MODEL
    timeout_seconds: float = 12.0  # one request to one model
    usd_inr: float = 88.0
    billing: Literal['free', 'paid'] = 'free'
    total_seconds: float = 22.0  # everything, retries and fallback included, before "AI is busy"

    @classmethod
    def from_env(cls) -> 'AIConfig':
        billing = os.environ.get('GEMINI_BILLING', 'free').strip().lower()
        return cls(
            api_key=(os.environ.get('GEMINI_API_KEY') or '').strip() or None,
            small_model=(os.environ.get('GEMINI_MODEL_SMALL') or DEFAULT_SMALL_MODEL).strip(),
            large_model=(os.environ.get('GEMINI_MODEL_LARGE') or DEFAULT_LARGE_MODEL).strip(),
            timeout_seconds=float(os.environ.get('AI_TIMEOUT_SECONDS') or 12),
            usd_inr=float(os.environ.get('AI_USD_INR') or 88),
            billing='paid' if billing == 'paid' else 'free',
            total_seconds=float(os.environ.get('AI_TOTAL_SECONDS') or 22),
        )

    @property
    def configured(self) -> bool:
        return bool(self.api_key)

    def model_for(self, tier: Tier) -> str:
        return self.large_model if tier == 'large' else self.small_model


@dataclass(frozen=True)
class AIResult:
    text: str
    model: str
    input_tokens: int
    output_tokens: int
    thought_tokens: int
    finish_reason: str
    blocked: bool
    fallback_used: bool
    attempts: int
    latency_ms: int


def route_tier(task: Literal['chat', 'draft'], agent: str, message: str = '') -> Tier:
    """Small, fast model for drafts and quick questions; larger model for multi-step reasoning."""
    if task == 'draft':
        return 'small'
    if agent == 'business' or len(message) > 280 or _ANALYSIS_HINT.search(message):
        return 'large'
    return 'small'


def _major_version(model: str) -> Optional[float]:
    match = re.match(r'gemini-(\d+(?:\.\d+)?)', model)
    return float(match.group(1)) if match else None


def thinking_config(model: str, tier: Tier) -> Optional[dict]:
    """Keep thinking cheap: Gemini 3+ takes a level; 2.5 Flash models take a token budget.

    Gemini 3+ stays at MINIMAL on both tiers: the app computes every figure itself, and LOW took 5–20 s
    per answer on the free tier (measured Nov 2026) against ~2 s for MINIMAL.
    """
    version = _major_version(model)
    if version is None:
        return None
    if version >= 3:
        return {'thinkingLevel': 'MINIMAL'}
    if 'flash' in model:
        return {'thinkingBudget': 0}
    return None


def build_request(model: str, tier: Tier, system: str, contents: list[dict], max_output_tokens: int) -> dict:
    generation: dict = {'maxOutputTokens': max_output_tokens}
    thinking = thinking_config(model, tier)
    if thinking:
        generation['thinkingConfig'] = thinking
    return {
        'systemInstruction': {'parts': [{'text': system}]},
        'contents': contents,
        'generationConfig': generation,
    }


def estimate_cost_micros_inr(model: str, input_tokens: int, output_tokens: int, usd_inr: float) -> int:
    """Millionths of a rupee. Price is per 1M tokens, so the 1e6 factors cancel."""
    price_in, price_out = PRICES_USD_PER_MILLION.get(model, UNKNOWN_MODEL_PRICE)
    return round((input_tokens * price_in + output_tokens * price_out) * usd_inr)


def parse_response(data: dict) -> tuple[str, str, bool, int, int, int]:
    """Return (text, finish_reason, blocked, input_tokens, output_tokens, thought_tokens)."""
    usage = data.get('usageMetadata') or {}
    input_tokens = int(usage.get('promptTokenCount') or 0)
    thought_tokens = int(usage.get('thoughtsTokenCount') or 0)
    output_tokens = int(usage.get('candidatesTokenCount') or 0) + thought_tokens
    if (data.get('promptFeedback') or {}).get('blockReason'):
        return '', 'BLOCKED', True, input_tokens, output_tokens, thought_tokens
    candidates = data.get('candidates') or []
    if not candidates:
        return '', 'EMPTY', True, input_tokens, output_tokens, thought_tokens
    candidate = candidates[0]
    finish = str(candidate.get('finishReason') or 'STOP')
    parts = (candidate.get('content') or {}).get('parts') or []
    text = ''.join(part.get('text', '') for part in parts if isinstance(part, dict) and not part.get('thought')).strip()
    blocked = finish in {'SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'RECITATION'} or (not text and finish != 'MAX_TOKENS')
    return text, finish, blocked, input_tokens, output_tokens, thought_tokens


class _Retryable(Exception):
    pass


class _ModelMissing(Exception):
    pass


async def _post(client: httpx.AsyncClient, config: AIConfig, model: str, body: dict, timeout: Optional[float] = None) -> dict:
    try:
        response = await client.post(
            f'{GEMINI_BASE_URL}/models/{model}:generateContent',
            headers={'x-goog-api-key': config.api_key or '', 'Content-Type': 'application/json'},
            json=body,
            timeout=timeout if timeout is not None else config.timeout_seconds,
        )
    except (httpx.TimeoutException, httpx.TransportError) as exc:
        raise _Retryable(type(exc).__name__) from exc
    if response.status_code in RETRYABLE_STATUS:
        raise _Retryable(f'HTTP {response.status_code}')
    if response.status_code == 404:
        raise _ModelMissing(model)
    if response.status_code >= 400:
        try:
            status = (response.json().get('error') or {}).get('status', '')
        except ValueError:
            status = ''
        logger.error('Gemini rejected request: HTTP %s %s (model %s)', response.status_code, status, model)
        raise AIRejected(f'HTTP {response.status_code}')
    try:
        return response.json()
    except ValueError as exc:
        raise _Retryable('invalid JSON') from exc


async def generate(
    config: AIConfig,
    *,
    tier: Tier,
    system: str,
    contents: list[dict],
    max_output_tokens: int,
    transport: Optional[httpx.AsyncBaseTransport] = None,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> AIResult:
    """Primary model (one retry on transient errors), then the other tier's model, then give up."""
    if not config.configured:
        raise AINotConfigured()
    primary = config.model_for(tier)
    alternate_tier: Tier = 'small' if tier == 'large' else 'large'
    plan: list[tuple[str, Tier, int]] = [(primary, tier, 2)]
    if config.model_for(alternate_tier) != primary:
        plan.append((config.model_for(alternate_tier), alternate_tier, 1))

    started = time.monotonic()
    deadline = started + config.total_seconds
    attempts = 0
    async with httpx.AsyncClient(timeout=config.timeout_seconds, transport=transport) as client:
        for index, (model, model_tier, tries) in enumerate(plan):
            body = build_request(model, model_tier, system, contents, max_output_tokens)
            for attempt in range(tries):
                remaining = deadline - time.monotonic()
                if remaining < MIN_ATTEMPT_SECONDS:
                    logger.warning('Gemini gave up after %.1fs (%s attempts)', time.monotonic() - started, attempts)
                    raise AIUnavailable()
                attempts += 1
                try:
                    data = await _post(client, config, model, body, timeout=min(config.timeout_seconds, remaining))
                except _Retryable as exc:
                    logger.warning('Gemini transient failure on %s (attempt %s): %s', model, attempts, exc)
                    if str(exc).endswith('Timeout'):
                        break  # a model that is this slow now won't be faster on a retry: try the other one
                    if attempt + 1 < tries:
                        await sleep(0.8)
                    continue
                except _ModelMissing:
                    logger.error('Gemini model %s not found; check GEMINI_MODEL_* settings', model)
                    break
                text, finish, blocked, input_tokens, output_tokens, thought_tokens = parse_response(data)
                return AIResult(
                    text=text, model=model, input_tokens=input_tokens, output_tokens=output_tokens,
                    thought_tokens=thought_tokens, finish_reason=finish, blocked=blocked,
                    fallback_used=index > 0, attempts=attempts,
                    latency_ms=int((time.monotonic() - started) * 1000),
                )
    raise AIUnavailable()
