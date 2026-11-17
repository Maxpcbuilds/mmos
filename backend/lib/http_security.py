import hmac
import ipaddress
import logging
import os
import re
import time
import traceback
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from fastapi import Request
from starlette.responses import JSONResponse
from lib import metrics
from lib.security import CSRF_COOKIE, valid_csrf

logger = logging.getLogger(__name__)


SAFE_METHODS = frozenset({'GET', 'HEAD', 'OPTIONS'})
# Server-to-server webhooks can't carry a browser CSRF token. Each path here MUST authenticate every
# request itself (routers/billing.py verifies Razorpay's HMAC signature, routers/whatsapp.py Meta's, before reading
# the body). Exact matches only — never prefixes.
SIGNATURE_AUTHENTICATED_PATHS = frozenset({'/api/v1/billing/webhooks/razorpay', '/api/billing/webhooks/razorpay',
                                           '/api/v1/whatsapp/webhook', '/api/whatsapp/webhook'})
SECURITY_RESPONSE_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    # The API only ever returns JSON or CSV downloads: nothing may run, load or be framed from it.
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    # The API shares its host with the app, so this also tells browsers to use HTTPS for every page.
    'Strict-Transport-Security': 'max-age=31536000',
}


def client_ip(request: Request) -> str:
    """Return a stable address while accepting forwarding headers only from an internal proxy.

    TRUST_FORWARDED_FOR=1 trusts X-Forwarded-For from any peer. Set it only where every request reaches the
    server through our own proxy, which replaces the header with the visitor's address (the Cloudflare
    Worker in cloudflare/src/index.ts does this; a Cloudflare Container has no public address of its own).
    """
    peer = request.client.host if request.client else "unknown"
    try:
        trusted_proxy = ipaddress.ip_address(peer).is_private or ipaddress.ip_address(peer).is_loopback
    except ValueError:
        trusted_proxy = False
    trusted_proxy = trusted_proxy or os.environ.get("TRUST_FORWARDED_FOR") == "1"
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


def _apply_security_headers(response, request_id: str):
    response.headers.update(SECURITY_RESPONSE_HEADERS)
    response.headers['X-Request-ID'] = request_id
    return response


_REQUEST_ID = re.compile(r'^[A-Za-z0-9-]{8,64}$')
# Ids, invoice payment tokens and unsubscribe tokens are replaced so the error log never holds a secret link.
_LONG_SEGMENT = re.compile(r'/[A-Za-z0-9_-]{16,}')


def safe_path(path: str) -> str:
    return _LONG_SEGMENT.sub('/:id', path)[:200]


async def _log_server_error(request: Request, request_id: str, exc: Exception) -> None:
    """Keep a short, data-free record of an unhandled error for Admin → System health (14 days)."""
    logger.error('Unhandled error %s on %s %s (request %s)', type(exc).__name__, request.method, safe_path(request.url.path), request_id,
                 exc_info=(type(exc), exc, exc.__traceback__))
    frame = traceback.extract_tb(exc.__traceback__)[-1] if exc.__traceback__ else None
    try:
        from lib.db import db  # late import: this module is imported before the database is configured in tests
        now = datetime.now(timezone.utc)
        await db.error_log.insert_one({'at': now.isoformat(), 'request_id': request_id, 'method': request.method, 'path': safe_path(request.url.path),
                                       'error': type(exc).__name__, 'where': f'{os.path.basename(frame.filename)}:{frame.lineno}' if frame else '',
                                       'expires_at': now + timedelta(days=14)})
    except Exception:  # noqa: BLE001 - recording an error must never cause another
        logger.warning('Could not record the server error')


async def security_headers(request: Request, call_next):
    incoming = request.headers.get('x-request-id', '')
    request_id = incoming if _REQUEST_ID.match(incoming) else uuid.uuid4().hex[:16]
    request.state.request_id = request_id
    is_mutating_api_request = request.url.path.startswith('/api') and request.method not in SAFE_METHODS
    if is_mutating_api_request and request.url.path not in SIGNATURE_AUTHENTICATED_PATHS:
        if _cross_site_request(request):
            return _apply_security_headers(JSONResponse({'detail': 'Cross-site request rejected.'}, status_code=403), request_id)
        # The header must carry a server-signed token. The cookie is compared only when the
        # browser actually stored it: third-party iframes may refuse cookies entirely.
        if not _has_valid_csrf(request):
            return _apply_security_headers(JSONResponse({'detail': 'Security token missing or invalid. Refresh the page and try again.'}, status_code=403), request_id)
    started = time.monotonic()
    try:
        response = await call_next(request)
    except Exception as exc:  # noqa: BLE001 - answer with a reference instead of a bare 500, and keep a record
        if request.url.path.startswith('/api'):
            metrics.record(500, time.monotonic() - started)
        await _log_server_error(request, request_id, exc)
        response = JSONResponse({'detail': f'Something went wrong on our side. Please try again. Reference: {request_id}'}, status_code=500)
        return _apply_security_headers(response, request_id)
    if request.url.path.startswith('/api'):
        metrics.record(response.status_code, time.monotonic() - started)
    return _apply_security_headers(response, request_id)