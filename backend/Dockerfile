# syntax=docker/dockerfile:1.7

# ---------- Stage 1: Build virtual environment ----------
FROM python:3.12-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /build

COPY requirements.txt .

RUN python -m venv /opt/venv \
    && /opt/venv/bin/pip install --upgrade pip \
    && /opt/venv/bin/pip install -r requirements.txt

# ---------- Stage 2: Minimal runtime ----------
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    PROVIDER_MODE=local_mock \
    LLM_API_BASE_URL=https://api.openai.com/v1 \
    LLM_MODEL=gpt-4o-mini \
    DB_PATH=/app/data/assessment.db \
    TRACES_DIR=/app/traces \
    MAX_INPUT_CHARS=4000 \
    MAX_TOKEN_BUDGET=1200 \
    MAX_STEPS=12 \
    CALL_TIMEOUT_S=5.0 \
    MAX_RETRIES=3

# Create non-root user and persistent directories
RUN groupadd --system --gid 1001 appgroup \
    && useradd --system --uid 1001 --gid appgroup --no-create-home appuser \
    && mkdir -p /app/data /app/traces \
    && chown -R appuser:appgroup /app

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv
COPY --chown=appuser:appgroup app ./app
COPY --chown=appuser:appgroup cli.py .

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3)" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
