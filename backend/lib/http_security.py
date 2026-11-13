import hmac
import ipaddress
import os
import time
from urllib.parse import urlsplit
from fastapi import Request
from starlette.responses import JSONResponse
from lib import metrics
from lib.security import CSRF_COOKIE, valid_csrf


SAFE_METHODS = frozenset({'GET', 'HEAD', 'OPTIONS'})
# Server-to-server webhooks can't carry a browser CSRF token. Each path here MUST authenticate every
# request itself (routers/billing.py verifies Razorpay's HMAC signature before reading the body).
# Exact matches only — never prefixes.
SIGNATURE_AUTHENTICATED_PATHS = frozenset({'/api/v1/billing/webhooks/razorpay', '/api/billing/webhooks/razorpay'})
SECURITY_RESPONSE_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
}


def client_ip(request: Request) -> str:
    """Return a stable address while accepting forwarding headers only from an internal proxy."""
    peer = request.client.host if request.client else "unknown"
    try:
        trusted_proxy = ipaddress.ip_address(peer).is_private or ipaddress.ip_address(peer).is_loopback
    except ValueError:
        trusted_proxy = False
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    if trusted_proxy and forwarded:
        try:
            return str(ipaddress.ip_address(forwarded))
        except ValueError:
            pass
    return peer


def public_origin() -> str:
    origin = os.environ['PUBLIC_APP_URL'].rstrip('/')
    parsed = urlsplit(origin)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.path or parsed.query or parsed.fragment or parsed.username:
        raise RuntimeError('PUBLIC_APP_URL must be the canonical HTTPS app origin')
    return origin


def _allowed_origins() -> set[str]:
    configured = (origin.strip().rstrip('/') for origin in os.environ.get('CORS_ORIGINS', '').split(','))
    return {public_origin(), *(origin for origin in configured if origin and origin != '*')}


def _cross_site_request(request: Request) -> bool:
    origin = request.headers.get('origin')
    return (
        (origin is not None and origin.rstrip('/') not in _allowed_origins())
        or request.headers.get('sec-fetch-site') == 'cross-site'
    )


def _has_valid_csrf(request: Request) -> bool:
    cookie = request.cookies.get(CSRF_COOKIE, '')
    header = request.headers.get('X-CSRF-Token', '')
    return valid_csrf(header) and (
        not cookie or not valid_csrf(cookie) or hmac.compare_digest(cookie, header)
    )


def _apply_security_headers(response):
    response.headers.update(SECURITY_RESPONSE_HEADERS)
    return response


async def security_headers(request: Request, call_next):
    is_mutating_api_request = request.url.path.startswith('/api') and request.method not in SAFE_METHODS
    if is_mutating_api_request and request.url.path not in SIGNATURE_AUTHENTICATED_PATHS:
        if _cross_site_request(request):
            return JSONResponse({'detail': 'Cross-site request rejected.'}, status_code=403)
        # The header must carry a server-signed token. The cookie is compared only when the
        # browser actually stored it: third-party iframes may refuse cookies entirely.
        if not _has_valid_csrf(request):
            return JSONResponse({'detail': 'Security token missing or invalid. Refresh the page and try again.'}, status_code=403)
    started = time.monotonic()
    try:
        response = await call_next(request)
    except Exception:
        if request.url.path.startswith('/api'):
            metrics.record(500, time.monotonic() - started)
        raise
    if request.url.path.startswith('/api'):
        metrics.record(response.status_code, time.monotonic() - started)
    return _apply_security_headers(response)