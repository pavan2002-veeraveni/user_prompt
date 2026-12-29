# Testing & Operations Guide

## 1. Automated Test Suite (66 Tests, 99% Coverage)

Run locally:
```bash
cd backend
pytest -v
```
`backend/pytest.ini` configures `pythonpath = .` and `testpaths = tests`, so bare `pytest -v` works directly (**66 passed, 99% line coverage** across `app/`).

### Coverage Summary

| Module | Coverage | Notes |
| --- | --- | --- |
| `app/api/routes.py` | **100%** | All endpoints + 400/404/422 paths |
| `app/main.py` | **100%** | Lifespan DB init + env-driven CORS |
| `app/db/database.py` | **100%** | Idempotent init, CRUD, ordering/limit, FK cascade delete, guaranteed connection close |
| `app/core/reliability.py` | **100%** | Retry, exhaustion, non-retry, timeout, strict quarantine schema, secret scrubbing, trace JSON |
| `app/core/sanitise.py` | **100%** | All 6 patterns + API key exfil, zero-width stripping, case/whitespace delimiter escaping, limits, guards |
| `app/core/tasks.py` | **100%** | All 5 tasks, `SUPPORTED_TASKS`, guardrail bounds validation, stability math, injection failure detection |
| `app/core/templating.py` | **100%** | `$var`/`${var}`, escaped `$$`, `$HOME` inside data, missing/extra vars, `allow_extra`, malformed templates |
| `app/core/provider.py` | **98%** | Adapter selection, URL trailing-slash normalization, mocked HTTP 429/5xx/4xx/timeout/network/malformed JSON/empty choices |
| `app/core/config.py` | **91%** | Only optional `ImportError` fallback for `dotenv` uncovered |
| **TOTAL** | **99%** | 444 statements, 3 missed |

### Test Files

1. **`backend/tests/test_assessment.py` (47 tests)** — covers strict templating (including `$$` literals, `$HOME` inside user data, non-dict variables), zero-width Unicode obfuscation stripping, all 6 `INJECTION_PATTERNS` + API key exfiltration, case/whitespace delimiter escaping, boundary/truncation/positive `max_chars` guards, mixed-sentiment stability math & wrong counts, compromised injection detection, strict `ValidatedModelResponse` quarantine (`""`, `"banana"`, `"yes"`, `1`), invalid guardrail bounds (`max_steps<=0`, `token_budget<=0`, `timeout_s<=0`), retry/exhaustion/non-retry, timeout without retry, secret scrubbing, and `save_trace_file()`.
2. **`backend/tests/test_api_and_db.py` (19 tests)** — uses `tmp_path` + `monkeypatch` for full isolation; covers SQLite CRUD, DESC ordering, limit, idempotent `init_db()`, `ON DELETE CASCADE`, FastAPI `TestClient` for all `/api/v1` routes + CORS allow/deny + `400`/`404`/`422`, `get_adapter()` mode/key selection, mocked `OpenAICompatibleAdapter` URL normalization + status/error/JSON/empty-choices mapping (including downstream quarantine), and `cli.py` subprocess end-to-end execution.

## 2. Operational Runbook

### Health Checks
```bash
# Backend API
curl -fsS http://localhost:8000/api/v1/health

# Frontend Nginx
curl -fsS http://localhost:5173/healthz

# Frontend -> Backend reverse proxy
curl -fsS http://localhost:5173/api/v1/health
```

### Switching Between Offline Mock and Live Provider
- **Offline deterministic (`local_mock`)**: default; no API key required; deterministic results and latency.
- **Live provider (`openai_compatible`)**: set both `PROVIDER_MODE=openai_compatible` and `LLM_API_KEY=<secret>` (and optionally `LLM_API_BASE_URL` and `LLM_MODEL`). If `LLM_API_KEY` is missing, `get_adapter()` silently falls back to `local_mock` — always confirm the active mode via `GET /api/v1/health`.

### Inspecting SQLite Database & JSON Traces
- **In Docker**:
  ```bash
  docker compose exec backend python -c "import sqlite3; c=sqlite3.connect('/app/data/assessment.db'); print(c.execute('SELECT run_id, task_name, status, adapter_mode FROM runs ORDER BY created_at DESC LIMIT 10').fetchall())"
  ```
- **JSON traces**: written to `./traces/trace_<task_name>_<run_id_8>.json` on the host.

### Backup & Restore (SQLite Named Volume)
```bash
# Backup assessment.db out of the running volume
docker compose exec backend python -c "import shutil; shutil.copy('/app/data/assessment.db', '/app/traces/assessment.db.bak')"

# Restore (stop backend first, copy back, restart)
docker compose stop backend
docker compose --profile cli run --rm --entrypoint python cli -c "import shutil; shutil.copy('/app/traces/assessment.db.bak', '/app/data/assessment.db')"
docker compose start backend
```

## 3. Known Limitations

1. **Defense in depth ≠ immunity**: Regex sanitisation and `<<<USER_DATA ... USER_DATA>>>` fencing lower risk but do not guarantee immunity against prompt injection on live LLMs.
2. **Heuristic token budgeting**: `estimate_tokens()` uses `ceil(len(text) / 4)` offline rather than a provider-native tokenizer.
3. **Offline adapter metrics**: `LocalDeterministicAdapter` produces deterministic mock outputs (`modal_agreement_rate = 1.0`, `10/10` injection pass rate). These verify pipeline mechanics, not real-LLM robustness.

## 4. Audit Fixes Completed & Remaining Items

Completed:
1. **`estimated_tokens` no longer redacted in trace metadata**: `RunTracer._scrub_secrets()` preserves non-secret token metrics while redacting real secret keys. (Older pre-fix trace JSON files in `traces/` still reflect historical output until regenerated.)
2. **Externalized `VITE_API_BASE_URL` & `CORS_ORIGINS`**: Configurable via env vars; Docker builds default the frontend to same-origin `/api/v1` through Nginx while local Vite dev defaults to `http://localhost:8000/api/v1`.
3. **Added `backend/pytest.ini`**: Bare `pytest -v` now passes without needing `PYTHONPATH=.`.
4. **Pre-emptive provider timeout**: `execute_with_retry_and_timeout()` uses `ThreadPoolExecutor` with `future.result(timeout=timeout_s)`.
5. **Populated `README.md` `pytest -v` block** with verified 66/66 passing output.
6. **Generated `frontend/package-lock.json` & fixed TypeScript resolution**: Scoped `typeRoots` to `./node_modules/@types`, typed `ImportMetaEnv` in `vite-env.d.ts`, and removed `any` types from `api.ts`/`App.tsx`. Verified `npx tsc --noEmit` and `npm run build` pass cleanly.
