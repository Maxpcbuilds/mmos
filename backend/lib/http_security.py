import hmac
import os
from urllib.parse import urlsplit
from fastapi import Request
from starlette.responses import JSONResponse
from lib.security import CSRF_COOKIE, valid_csrf


def public_origin() -> str:
    origin = os.environ['PUBLIC_APP_URL'].rstrip('/')
    parsed = urlsplit(origin)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.path or parsed.query or parsed.fragment or parsed.username:
        raise RuntimeError('PUBLIC_APP_URL must be the canonical HTTPS app origin')
    return origin


async def security_headers(request: Request, call_next):
    if request.url.path.startswith('/api') and request.method not in ('GET', 'HEAD', 'OPTIONS'):
        origin = request.headers.get('origin')
        allowed = {public_origin(), *(s.strip().rstrip('/') for s in os.environ.get('CORS_ORIGINS', '').split(',') if s.strip() != '*')}
        cookie = request.cookies.get(CSRF_COOKIE, '')
        header = request.headers.get('X-CSRF-Token', '')
        if (origin and origin.rstrip('/') not in allowed) or request.headers.get('sec-fetch-site') == 'cross-site':
            return JSONResponse({'detail': 'Cross-site request rejected.'}, status_code=403)
        # The header must carry a server-signed token. The cookie is compared only when the
        # browser actually stored it: third-party iframes may refuse cookies entirely.
        if not valid_csrf(header) or (cookie and valid_csrf(cookie) and not hmac.compare_digest(cookie, header)):
            return JSONResponse({'detail': 'Security token missing or invalid. Refresh the page and try again.'}, status_code=403)
    response = await call_next(request)
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'no-referrer'
    response.headers['Cache-Control'] = 'no-store'
    return response