"""Load test: many people using the dashboard at once, some of them creating invoices.

    python ops/loadtest.py --base-url https://<preview-host> --email you@example.com --password '…' --users 20 --seconds 60 --write

Use a TEST account on the preview site, never production customers' accounts: --write creates real
invoices (as drafts, numbered in that business's series). Each simulated person signs in once, then loops:
open the dashboard (8 requests, like the Overview page), and with --write also creates a draft invoice
every third loop. Prints, per request type, how many ran, the median / 95th percentile / slowest time,
and errors. Rate limits (300 changes a minute per person) apply, so very high --users with --write will
see some 429s — that is the protection working, and they are counted separately.
"""

import argparse
import asyncio
import statistics
import time
from collections import defaultdict
from datetime import date, timedelta

import httpx

DASHBOARD = ['/auth/me', '/finance/summary', '/analytics/summary?months=6', '/customers', '/finance/invoices', '/notifications',
             '/billing/subscription', '/finance/reminders']


async def sign_in(client: httpx.AsyncClient, email: str, password: str) -> str:
    token = (await client.get('/api/v1/auth/csrf')).json()['token']
    resp = await client.post('/api/v1/auth/login', json={'email': email, 'password': password}, headers={'X-CSRF-Token': token})
    resp.raise_for_status()
    return (await client.get('/api/v1/auth/csrf')).json()['token']


async def person(index: int, args, timings: dict, errors: dict, transport=None) -> None:
    async with httpx.AsyncClient(base_url=args.base_url, timeout=60, transport=transport) as client:
        csrf = await sign_in(client, args.email, args.password)
        customer_id = None
        if args.write:
            customers = (await client.get('/api/v1/customers')).json()
            customer_id = customers[0]['id'] if customers else None
        deadline = time.monotonic() + args.seconds
        loop = 0
        while time.monotonic() < deadline:
            for path in DASHBOARD:
                await _timed(client.get(f'/api/v1{path}'), path.split('?')[0], timings, errors)
            if args.write and customer_id and loop % 3 == 0:
                body = {'customer_id': customer_id, 'issue_date': date.today().isoformat(), 'due_date': (date.today() + timedelta(days=15)).isoformat(),
                        'lines': [{'description': f'Load test {index}-{loop}', 'sac': '998314', 'qty': 1, 'rate_paise': 100_000, 'gst_rate': 18}]}
                await _timed(client.post('/api/v1/finance/invoices', json=body, headers={'X-CSRF-Token': csrf}), 'POST /finance/invoices', timings, errors)
            loop += 1


async def _timed(request, label: str, timings: dict, errors: dict) -> None:
    started = time.monotonic()
    try:
        resp = await request
        status = resp.status_code
    except httpx.HTTPError as exc:
        status = type(exc).__name__
    timings[label].append(time.monotonic() - started)
    if status == 429:
        errors[label + ' (rate limited)'] += 1
    elif not isinstance(status, int) or status >= 400:
        errors[f'{label} → {status}'] += 1


def report(timings: dict, errors: dict, seconds: float) -> str:
    lines = [f'{"request":34} {"count":>7} {"median":>8} {"p95":>8} {"slowest":>8}']
    total = 0
    for label, values in sorted(timings.items()):
        values.sort()
        total += len(values)
        p95 = values[max(0, int(len(values) * 0.95) - 1)]
        lines.append(f'{label:34} {len(values):7} {statistics.median(values) * 1000:7.0f}ms {p95 * 1000:7.0f}ms {values[-1] * 1000:7.0f}ms')
    lines.append(f'\n{total} requests in {seconds:.0f} s = {total / seconds:.1f} requests/second')
    lines.append('errors: ' + (', '.join(f'{k}: {v}' for k, v in sorted(errors.items())) or 'none'))
    return '\n'.join(lines)


async def run(args, transport=None) -> str:
    timings: dict[str, list[float]] = defaultdict(list)
    errors: dict[str, int] = defaultdict(int)
    started = time.monotonic()
    await asyncio.gather(*(person(i, args, timings, errors, transport) for i in range(args.users)))
    return report(timings, errors, time.monotonic() - started)


def parse(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--base-url', required=True, help='https://… of the PREVIEW site')
    parser.add_argument('--email', required=True)
    parser.add_argument('--password', required=True)
    parser.add_argument('--users', type=int, default=10, help='people using the app at the same time')
    parser.add_argument('--seconds', type=int, default=30)
    parser.add_argument('--write', action='store_true', help='also create draft invoices (test accounts only)')
    return parser.parse_args(argv)


if __name__ == '__main__':
    print(asyncio.run(run(parse())))
