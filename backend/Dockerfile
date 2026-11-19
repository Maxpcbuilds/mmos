# MAXIMUMOS backend: the image Cloudflare Containers runs. `wrangler deploy` (cloudflare/) builds it for
# linux/amd64; settings and keys arrive as environment variables from the Worker, never from files.
FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
# requirements-deploy.lock pins every package (and the packages they need) to one version and its SHA-256, so the
# image is built from exactly what was checked; a changed or swapped package file stops the build. It comes from
# requirements-deploy.txt (see ops/RUNBOOK.md → "Updating backend packages").
COPY requirements-deploy.txt requirements-deploy.lock ./
RUN pip install --require-hashes --no-deps -r requirements-deploy.lock

COPY . .
RUN useradd --system --no-create-home --uid 10001 app
USER app

EXPOSE 8001
# One process: the in-process scheduler (lib/scheduler.py) runs the every-minute jobs.
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8001", "--no-server-header", "--timeout-graceful-shutdown", "20"]
