"""Unit tests for running on Cloudflare: email through Resend, the visitor's address behind the Worker,
launch checklist wording, and the Docker image's package list. No network, no database server."""

import ast
import asyncio
import importlib.metadata as md
import json
import os
import re
import sys
from pathlib import Path

import httpx
import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient
from starlette.requests import Request

os.environ.setdefault('MONGO_URL', 'mongodb://localhost:1')
os.environ.setdefault('DB_NAME', 'unit')
os.environ.setdefault('JWT_SECRET', 'unit-test-secret-value')
os.environ.setdefault('EMAIL_FROM_NAME', 'MAXIMUMOS')
os.environ.setdefault('PUBLIC_APP_URL', 'https://localhost')

from lib import email, launch, platform_config  # noqa: E402
from lib.http_security import client_ip  # noqa: E402

BACKEND = Path(__file__).resolve().parent.parent
HTML = '<p>Your invoice INV-7 has a balance of Rs 1,200.</p>'


# ---------- email ----------

@pytest.fixture
def sent(monkeypatch):
    """Capture what send_email posts; the fake provider answers with `reply` (status, json)."""
    calls, reply = [], {'status': 200, 'json': {'id': 'msg_1'}}
    real = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append({'url': str(request.url), 'headers': dict(request.headers), 'json': json.loads(request.content)})
        return httpx.Response(reply['status'], json=reply['json'])
    monkeypatch.setattr(httpx, 'AsyncClient', lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(email, 'RESEND_API_KEY', 're_unit')
    monkeypatch.setattr(email, 'EMAIL_FROM_ADDRESS', 'no-reply@maximumos.site')
    monkeypatch.setattr(email, 'EMAIL_KEY', '')
    monkeypatch.setattr(email, 'EMAIL_REPLY_TO', 'maximumlabs.support@gmail.com')
    return calls, reply


def send(**kw):
    return asyncio.run(email.send_email(to='asha@example.com', subject='Payment reminder', html=HTML, **kw))


def test_resend_gets_our_address_with_the_business_name(sent):
    calls, _ = sent
    assert send(from_name='Sharma & Sons, Chennai via MAXIMUMOS') == 'msg_1'
    call = calls[0]
    assert call['url'] == 'https://api.resend.com/emails'
    assert call['headers']['authorization'] == 'Bearer re_unit'
    assert call['json']['from'] == '"Sharma & Sons, Chennai via MAXIMUMOS" <no-reply@maximumos.site>'
    assert call['json']['to'] == ['asha@example.com'] and call['json']['reply_to'] == 'maximumlabs.support@gmail.com'


def test_sender_name_cannot_break_out_of_the_quotes(sent):
    calls, _ = sent
    send(from_name='Evil" <ceo@bank.example>\r\nBcc: x@y')
    sender = calls[0]['json']['from']
    assert sender.endswith(' <no-reply@maximumos.site>') and sender.count('"') == 2 and '@bank' not in sender and '\n' not in sender


@pytest.mark.parametrize('status,body', [(429, {'name': 'rate_limit_exceeded'}), (429, {'name': 'daily_quota_exceeded'}),
                                         (403, {'name': 'monthly_quota_exceeded'})])
def test_out_of_quota_means_try_later(sent, status, body):
    _, reply = sent
    reply.update(status=status, json=body)
    with pytest.raises(HTTPException) as err:
        send()
    assert err.value.status_code == 503


def test_a_rejected_email_is_a_failure(sent):
    _, reply = sent
    reply.update(status=422, json={'name': 'validation_error', 'message': 'Invalid `to` field.'})
    with pytest.raises(HTTPException) as err:
        send()
    assert err.value.status_code == 502


def test_without_any_email_service_nothing_is_sent(sent, monkeypatch):
    calls, _ = sent
    monkeypatch.setattr(email, 'RESEND_API_KEY', '')
    assert email.provider() == ''
    with pytest.raises(HTTPException) as err:
        send()
    assert err.value.status_code == 503 and not calls


def test_resend_needs_a_from_address_and_emergent_still_works(sent, monkeypatch):
    calls, _ = sent
    monkeypatch.setattr(email, 'EMAIL_FROM_ADDRESS', '')
    monkeypatch.setattr(email, 'EMAIL_KEY', 'emergent_unit')
    assert email.provider() == 'emergent'
    send()
    assert calls[0]['url'].startswith('https://integrations.emergentagent.com/') and calls[0]['headers']['x-email-key'] == 'emergent_unit'


# ---------- visitor address ----------

def _request(peer: str, forwarded: str | None) -> Request:
    headers = [(b'x-forwarded-for', forwarded.encode())] if forwarded else []
    return Request({'type': 'http', 'method': 'GET', 'path': '/', 'headers': headers, 'client': (peer, 4321)})


def test_forwarded_address_is_ignored_from_a_public_peer_by_default(monkeypatch):
    monkeypatch.delenv('TRUST_FORWARDED_FOR', raising=False)
    assert client_ip(_request('8.8.8.8', '49.207.12.34')) == '8.8.8.8'
    assert client_ip(_request('10.0.0.5', '49.207.12.34')) == '49.207.12.34'


def test_behind_the_worker_the_visitor_address_is_used(monkeypatch):
    monkeypatch.setenv('TRUST_FORWARDED_FOR', '1')
    assert client_ip(_request('8.8.8.8', '49.207.12.34')) == '49.207.12.34'
    assert client_ip(_request('8.8.8.8', '2401:4900:1c00::5')) == '2401:4900:1c00::5'
    assert client_ip(_request('8.8.8.8', 'not-an-address')) == '8.8.8.8'
    assert client_ip(_request('8.8.8.8', None)) == '8.8.8.8'


# ---------- launch checklist ----------

def _checklist(env: dict, monkeypatch) -> dict:
    fake = AsyncMongoMockClient(tz_aware=True)['unit_launch']
    monkeypatch.setattr(launch, 'db', fake)
    monkeypatch.setattr(platform_config, 'db', fake)
    return {item['key']: item for item in asyncio.run(launch.checklist(env=env))['items']}


def test_workers_dev_address_is_not_your_own_domain(monkeypatch):
    items = _checklist({'PUBLIC_APP_URL': 'https://maximumos.someone.workers.dev'}, monkeypatch)
    assert items['domain']['status'] == 'todo' and 'Cloudflare' in items['domain']['fix']
    assert launch.own_domain({'PUBLIC_APP_URL': 'https://maximumos.site'}) == 'maximumos.site'


def test_email_item_asks_for_resend_until_it_is_set_up(monkeypatch):
    base = {'PUBLIC_APP_URL': 'https://maximumos.someone.workers.dev'}
    assert _checklist(base, monkeypatch)['email']['status'] == 'todo'
    half = _checklist({**base, 'RESEND_API_KEY': 're_x'}, monkeypatch)['email']
    assert half['status'] == 'todo' and 'EMAIL_FROM_ADDRESS' in half['fix']
    ready = _checklist({**base, 'RESEND_API_KEY': 're_x', 'EMAIL_FROM_ADDRESS': 'no-reply@maximumos.site'}, monkeypatch)['email']
    assert ready['status'] == 'recommended' and 'no-reply@maximumos.site' in ready['detail']


# ---------- Docker image ----------

def _norm(name: str) -> str:
    return re.sub(r'[-_.]+', '-', name).lower()


def _requirements(path: Path) -> dict[str, str]:
    """name -> the rest of the line (version spec), comments dropped."""
    out = {}
    for line in path.read_text().splitlines():
        line = line.split('#', 1)[0].strip()
        if line:
            name = re.split(r'[<>=!~;\[ ]', line, maxsplit=1)[0]
            out[_norm(name)] = line[len(name):].strip()
    return out


def _with_dependencies(names) -> set[str]:
    seen, todo = set(), list(names)
    while todo:
        name = todo.pop()
        if name in seen:
            continue
        seen.add(name)
        try:
            requires = md.requires(name) or []
        except md.PackageNotFoundError:
            continue
        todo += [_norm(re.split(r'[<>=!~;\[ (]', r, maxsplit=1)[0]) for r in requires if 'extra ==' not in r]
    return seen


def _imported_packages() -> set[str]:
    files = [BACKEND / 'server.py', *(p for d in ('lib', 'routers', 'models') for p in (BACKEND / d).rglob('*.py'))]
    modules = set()
    for path in files:
        for node in ast.walk(ast.parse(path.read_text(encoding='utf-8'))):
            if isinstance(node, ast.Import):
                modules.update(alias.name.split('.')[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                modules.add(node.module.split('.')[0])
    return {m for m in modules if m not in sys.stdlib_module_names and m not in {'server', 'lib', 'routers', 'models'}}


def test_every_package_the_app_imports_is_in_the_image():
    deploy = _requirements(BACKEND / 'requirements-deploy.txt')
    installed = _with_dependencies(deploy)
    owners = md.packages_distributions()
    missing = {m: owners.get(m) for m in sorted(_imported_packages()) if not {_norm(d) for d in owners.get(m, [])} & installed}
    assert not missing, f'Add these to requirements-deploy.txt: {missing}'
    for needed_at_runtime in ('uvicorn', 'bcrypt', 'email-validator', 'tzdata'):
        assert needed_at_runtime in deploy


def test_image_versions_match_development_and_leave_out_emergent_and_tools():
    deploy, dev = _requirements(BACKEND / 'requirements-deploy.txt'), _requirements(BACKEND / 'requirements.txt')
    assert {name: spec for name, spec in deploy.items() if dev.get(name) != spec} == {}
    assert not {'emergentintegrations', 'pytest', 'pandas', 'numpy'} & deploy.keys()


def test_image_never_contains_local_keys_or_tests():
    ignored = (BACKEND / '.dockerignore').read_text().split()
    assert {'.env', '*.env', 'tests'} <= set(ignored)
    dockerfile = (BACKEND / 'Dockerfile').read_text()
    assert 'requirements-deploy.txt' in dockerfile and 'USER app' in dockerfile


def test_server_image_installs_the_hashed_lock_and_it_matches_the_package_list():
    """Every package in requirements-deploy.txt is pinned exactly, and the lock has the same version with SHA-256 hashes."""
    deploy = _requirements(BACKEND / 'requirements-deploy.txt')
    loose = {name: spec for name, spec in deploy.items() if not spec.startswith('==')}
    assert not loose, f'Pin these with == in requirements-deploy.txt and requirements.txt: {loose}'
    text = (BACKEND / 'requirements-deploy.lock').read_text(encoding='utf-8')
    locked = {_norm(m.group(1)): m.group(2) for m in re.finditer(r'^([A-Za-z0-9_.-]+)==([^\s;\\]+)', text, re.M)}
    stale = {name: (spec, locked.get(name)) for name, spec in deploy.items() if locked.get(name) != spec[2:]}
    assert not stale, f'requirements-deploy.lock is out of date (wanted, locked): {stale}. Rebuild it: ops/RUNBOOK.md → "Updating backend packages"'
    blocks = re.split(r'\n(?=[A-Za-z0-9_.-]+==)', text.split('\n', 3)[3])
    assert all('--hash=sha256:' in block for block in blocks if block.strip())
    dockerfile = (BACKEND / 'Dockerfile').read_text()
    assert 'pip install --require-hashes --no-deps -r requirements-deploy.lock' in dockerfile
