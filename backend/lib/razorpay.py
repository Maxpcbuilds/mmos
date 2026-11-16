"""Razorpay Subscriptions gateway (autopay mandates). Server-side keys only; never logged or returned.

Configured by RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET and one Razorpay plan id
per paid plan (RAZORPAY_PLAN_STARTER / _PROFESSIONAL / _BUSINESS, each created in the Razorpay
dashboard at the GST-inclusive monthly price). Without them, online payment endpoints report
"not set up" and the rest of billing (trials, plan display) keeps working.

Docs: create subscription POST /v1/subscriptions (future `start_at` delays the first charge);
checkout signature = HMAC-SHA256(payment_id + "|" + stored subscription_id, key_secret);
webhook signature = HMAC-SHA256(raw body, webhook_secret) in X-Razorpay-Signature.

Invoice payments for businesses (lib/payments.py) use the same MAXIMUMOS account with Razorpay Route:
each business is a Route "linked account" (POST /v2/accounts, stakeholder, route product, settlement bank
account); customers pay an Order (POST /v1/orders, checkout signature = HMAC(order_id|payment_id)); the
captured amount minus Razorpay's fee is transferred to the business (POST /v1/payments/:id/transfers).
Needs RAZORPAY_ROUTE_ENABLED=true once Razorpay has approved Route for the account.
"""

import hashlib
import hmac
import logging
import os
from typing import Optional

import httpx

logger = logging.getLogger(__name__)
API_ROOT = 'https://api.razorpay.com'
API_BASE = f'{API_ROOT}/v1'
CHECKOUT_SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js'
TOTAL_MONTHLY_CYCLES = 120


class GatewayError(Exception):
    pass


# Business category -> Razorpay profile category/subcategory for Route linked accounts.
# Check against Razorpay's business category list when Route is first switched on for real.
ROUTE_CATEGORIES = {
    'retail-shop': ('ecommerce', 'ecommerce_marketplace'),
    'coaching-centre': ('education', 'coaching'),
    'freelancer': ('services', 'consulting_and_outsourcing'),
    'digital-agency': ('it_and_software', 'web_development'),
    'service-company': ('services', 'consulting_and_outsourcing'),
    'other': ('services', 'consulting_and_outsourcing'),
}


def _hmac_hex(secret: str, message: bytes) -> str:
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


class RazorpayGateway:
    name = 'razorpay'

    def __init__(self, env=os.environ):
        self.env = env
        self.key_id = (env.get('RAZORPAY_KEY_ID') or '').strip()
        self.key_secret = (env.get('RAZORPAY_KEY_SECRET') or '').strip()
        self.webhook_secret = (env.get('RAZORPAY_WEBHOOK_SECRET') or '').strip()
        self.plan_ids = {plan: (env.get(f'RAZORPAY_PLAN_{plan.upper()}') or '').strip() for plan in ('starter', 'professional', 'business')}

    @property
    def configured(self) -> bool:
        return bool(self.key_id and self.key_secret and self.webhook_secret)

    @property
    def route_enabled(self) -> bool:
        """Collecting invoice payments for businesses needs Razorpay Route approved on the MAXIMUMOS account."""
        return self.configured and (self.env.get('RAZORPAY_ROUTE_ENABLED') or '').strip().lower() in ('1', 'true', 'yes')

    def plan_available(self, plan: str) -> bool:
        return self.configured and bool(self.plan_ids.get(plan))

    async def create_subscription(self, plan: str, *, start_at: Optional[int], expire_by: int, notes: dict) -> dict:
        body = {'plan_id': self.plan_ids[plan], 'total_count': TOTAL_MONTHLY_CYCLES, 'quantity': 1, 'customer_notify': 1, 'expire_by': expire_by, 'notes': notes}
        if start_at:
            body['start_at'] = start_at
        return await self._request('POST', '/subscriptions', body)

    async def fetch_plan(self, plan_id: str) -> dict:
        return await self._request('GET', f'/plans/{plan_id}')

    async def cancel_subscription(self, subscription_id: str, *, at_cycle_end: bool) -> dict:
        return await self._request('POST', f'/subscriptions/{subscription_id}/cancel', {'cancel_at_cycle_end': 1 if at_cycle_end else 0})

    async def fetch_subscription(self, subscription_id: str) -> dict:
        return await self._request('GET', f'/subscriptions/{subscription_id}')

    async def subscription_invoices(self, subscription_id: str) -> list[dict]:
        """Razorpay raises one invoice per subscription charge; each paid one carries payment_id and its billing period."""
        return (await self._request('GET', f'/invoices?subscription_id={subscription_id}&count=100')).get('items', [])

    async def refund_payment(self, payment_id: str, amount_paise: int, notes: dict) -> dict:
        return await self._request('POST', f'/payments/{payment_id}/refund', {'amount': amount_paise, 'speed': 'normal', 'notes': notes})

    async def payment_refunds(self, payment_id: str) -> list[dict]:
        return (await self._request('GET', f'/payments/{payment_id}/refunds?count=100')).get('items', [])

    def checkout_signature_valid(self, payment_id: str, subscription_id: str, signature: str) -> bool:
        expected = _hmac_hex(self.key_secret, f'{payment_id}|{subscription_id}'.encode())
        return bool(signature) and hmac.compare_digest(expected, signature)

    def webhook_signature_valid(self, raw_body: bytes, signature: str) -> bool:
        return bool(self.webhook_secret and signature) and hmac.compare_digest(_hmac_hex(self.webhook_secret, raw_body), signature)

    # ---------- invoice payments (Orders + Route) ----------

    async def create_order(self, amount_paise: int, *, receipt: str, notes: dict) -> dict:
        return await self._request('POST', '/orders', {'amount': amount_paise, 'currency': 'INR', 'receipt': receipt[:40], 'notes': notes})

    async def fetch_payment(self, payment_id: str) -> dict:
        return await self._request('GET', f'/payments/{payment_id}')

    async def capture_payment(self, payment_id: str, amount_paise: int) -> dict:
        return await self._request('POST', f'/payments/{payment_id}/capture', {'amount': amount_paise, 'currency': 'INR'})

    async def order_payments(self, order_id: str) -> list[dict]:
        return (await self._request('GET', f'/orders/{order_id}/payments')).get('items', [])

    def order_signature_valid(self, order_id: str, payment_id: str, signature: str) -> bool:
        expected = _hmac_hex(self.key_secret, f'{order_id}|{payment_id}'.encode())
        return bool(signature) and hmac.compare_digest(expected, signature)

    async def transfer(self, payment_id: str, account_id: str, amount_paise: int, notes: dict) -> dict:
        body = {'transfers': [{'account': account_id, 'amount': amount_paise, 'currency': 'INR', 'notes': notes, 'on_hold': False}]}
        return (await self._request('POST', f'/payments/{payment_id}/transfers', body))['items'][0]

    async def onboard_linked_account(self, d: dict) -> dict:
        """Route onboarding: account -> stakeholder -> route product -> settlement bank account (docs: /v2/accounts)."""
        category, subcategory = ROUTE_CATEGORIES.get(d['business_category'], ROUTE_CATEGORIES['other'])
        address = {'street1': d['street'][:100], 'street2': d.get('street2') or d['city'], 'city': d['city'], 'state': d['state'].upper(),
                   'postal_code': d['postal_code'], 'country': 'IN'}
        account = await self._request('POST', '/v2/accounts', {
            'email': d['email'], 'phone': d['phone'], 'type': 'route', 'reference_id': d['reference_id'][:512],
            'legal_business_name': d['legal_business_name'], 'business_type': d['business_type'], 'contact_name': d['contact_name'],
            'profile': {'category': category, 'subcategory': subcategory, 'addresses': {'registered': address}},
            'legal_info': {k: v for k, v in (('pan', d['pan']), ('gst', d.get('gstin'))) if v},
        })
        stakeholder = await self._request('POST', f'/v2/accounts/{account["id"]}/stakeholders', {'name': d['contact_name'], 'email': d['email'], 'kyc': {'pan': d['pan']}})
        product = await self._request('POST', f'/v2/accounts/{account["id"]}/products', {'product_name': 'route', 'tnc_accepted': True})
        product = await self._request('PATCH', f'/v2/accounts/{account["id"]}/products/{product["id"]}', {
            'settlements': {'account_number': d['account_number'], 'ifsc_code': d['ifsc'], 'beneficiary_name': d['beneficiary_name']}, 'tnc_accepted': True})
        return {'account_id': account['id'], 'stakeholder_id': stakeholder.get('id'), 'product_id': product['id'], 'activation_status': product.get('activation_status', 'requested')}

    async def route_status(self, account_id: str, product_id: str) -> str:
        return (await self._request('GET', f'/v2/accounts/{account_id}/products/{product_id}')).get('activation_status', 'requested')

    async def _request(self, method: str, path: str, body: dict | None = None) -> dict:
        url = f'{API_ROOT}{path}' if path.startswith('/v2/') else f'{API_BASE}{path}'
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                response = await client.request(method, url, json=body, auth=(self.key_id, self.key_secret))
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
