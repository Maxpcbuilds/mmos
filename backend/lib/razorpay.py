"""Razorpay Subscriptions gateway (autopay mandates). Server-side keys only; never logged or returned.

Configured by RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET and one Razorpay plan id
per paid plan (RAZORPAY_PLAN_STARTER / _PROFESSIONAL / _BUSINESS, each created in the Razorpay
dashboard at the GST-inclusive monthly price). Without them, online payment endpoints report
"not set up" and the rest of billing (trials, plan display) keeps working.

Docs: create subscription POST /v1/subscriptions (future `start_at` delays the first charge);
checkout signature = HMAC-SHA256(payment_id + "|" + stored subscription_id, key_secret);
webhook signature = HMAC-SHA256(raw body, webhook_secret) in X-Razorpay-Signature.
"""

import hashlib
import hmac
import logging
import os
from typing import Optional

import httpx

logger = logging.getLogger(__name__)
API_BASE = 'https://api.razorpay.com/v1'
CHECKOUT_SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js'
TOTAL_MONTHLY_CYCLES = 120


class GatewayError(Exception):
    pass


def _hmac_hex(secret: str, message: bytes) -> str:
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


class RazorpayGateway:
    name = 'razorpay'

    def __init__(self, env=os.environ):
        self.key_id = (env.get('RAZORPAY_KEY_ID') or '').strip()
        self.key_secret = (env.get('RAZORPAY_KEY_SECRET') or '').strip()
        self.webhook_secret = (env.get('RAZORPAY_WEBHOOK_SECRET') or '').strip()
        self.plan_ids = {plan: (env.get(f'RAZORPAY_PLAN_{plan.upper()}') or '').strip() for plan in ('starter', 'professional', 'business')}

    @property
    def configured(self) -> bool:
        return bool(self.key_id and self.key_secret and self.webhook_secret)

    def plan_available(self, plan: str) -> bool:
        return self.configured and bool(self.plan_ids.get(plan))

    async def create_subscription(self, plan: str, *, start_at: Optional[int], expire_by: int, notes: dict) -> dict:
        body = {'plan_id': self.plan_ids[plan], 'total_count': TOTAL_MONTHLY_CYCLES, 'quantity': 1, 'customer_notify': 1, 'expire_by': expire_by, 'notes': notes}
        if start_at:
            body['start_at'] = start_at
        return await self._request('POST', '/subscriptions', body)

    async def cancel_subscription(self, subscription_id: str, *, at_cycle_end: bool) -> dict:
        return await self._request('POST', f'/subscriptions/{subscription_id}/cancel', {'cancel_at_cycle_end': 1 if at_cycle_end else 0})

    def checkout_signature_valid(self, payment_id: str, subscription_id: str, signature: str) -> bool:
        expected = _hmac_hex(self.key_secret, f'{payment_id}|{subscription_id}'.encode())
        return bool(signature) and hmac.compare_digest(expected, signature)

    def webhook_signature_valid(self, raw_body: bytes, signature: str) -> bool:
        return bool(self.webhook_secret and signature) and hmac.compare_digest(_hmac_hex(self.webhook_secret, raw_body), signature)

    async def _request(self, method: str, path: str, body: dict) -> dict:
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                response = await client.request(method, f'{API_BASE}{path}', json=body, auth=(self.key_id, self.key_secret))
        except httpx.HTTPError as exc:
            logger.error('Razorpay request failed: %s', type(exc).__name__)
            raise GatewayError('Payment provider unreachable') from exc
        if response.status_code >= 400:
            try:
                description = (response.json().get('error') or {}).get('description', '')
            except ValueError:
                description = ''
            logger.error('Razorpay %s %s -> %s %s', method, path.split('/')[1], response.status_code, description)
            raise GatewayError(description or f'Payment provider error {response.status_code}')
        return response.json()


def gateway():
    """Looked up per call so configuration changes and test doubles apply without restarts."""
    return GATEWAY_FACTORY()


GATEWAY_FACTORY = RazorpayGateway
