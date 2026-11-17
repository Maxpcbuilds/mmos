# MAXIMUMOS backend: the image Cloudflare Containers runs. `wrangler deploy` (cloudflare/) builds it for
# linux/amd64; settings and keys arrive as environment variables from the Worker, never from files.
FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
COPY requirements-deploy.txt .
RUN pip install -r requirements-deploy.txt

COPY . .
RUN useradd --system --no-create-home --uid 10001 app
USER app

EXPOSE 8001
# One process: the in-process scheduler (lib/scheduler.py) runs the every-minute jobs.
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8001", "--no-server-header", "--timeout-graceful-shutdown", "20"]
