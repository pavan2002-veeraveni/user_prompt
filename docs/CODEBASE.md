# Codebase Reference

This document maps every file and module in the **Topic 6 — Create and Validate User Prompts** repository, based directly on the current source code.

## Directory Layout

```text
topic6-user-prompts/
├── .dockerignore                          # Root Docker build ignore rules
├── .gitignore                             # Git ignore rules (.venv, .env, data/, dist/, etc.)
├── docker-compose.yml                     # Full-stack Compose definition (backend, frontend, cli profile)
├── README.md                              # Assessment overview, verified evidence, and reflection
├── .github/
│   └── workflows/
│       └── ci-cd.yml                      # Single end-to-end GitHub Actions CI/CD pipeline
├── backend/
│   ├── .dockerignore                      # Backend image context exclusions
│   ├── .env.example                       # Environment variable template
│   ├── Dockerfile                         # Multi-stage Python 3.12-slim image (non-root appuser)
│   ├── cli.py                             # CLI entry point invoking shared core task runner
│   ├── pytest.ini                         # Pytest discovery & pythonpath = . config
│   ├── requirements.txt                   # Pinned Python dependencies
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py                        # FastAPI app factory, lifespan DB init, CORS middleware
│   │   ├── api/
│   │   │   ├── __init__.py
│   │   │   └── routes.py                  # REST API router mounted at /api/v1
│   │   ├── core/
│   │   │   ├── __init__.py
│   │   │   ├── config.py                  # Frozen Settings dataclass populated from env vars
│   │   │   ├── provider.py                # BaseAdapter, LocalDeterministicAdapter, OpenAICompatibleAdapter
│   │   │   ├── reliability.py             # Retry, timeout, token heuristic, RunTracer, quarantine validation
│   │   │   ├── sanitise.py                # Input length enforcement, regex redaction, delimiter escaping/fencing
│   │   │   ├── tasks.py                   # Shared orchestrator for all 5 assessment tasks
│   │   │   └── templating.py              # Strict string.Template renderer rejecting missing/extra/malformed vars
│   │   └── db/
│   │       ├── __init__.py
│   │       └── database.py                # SQLite schema initialization and CRUD helpers (runs, trace_events)
│   └── tests/
│       ├── test_api_and_db.py             # 19 integration tests (FastAPI API, CORS, SQLite cascade, mocked HTTP adapter, CLI)
│       └── test_assessment.py             # 47 unit/task tests (all 5 tasks, edge cases, reliability, scrubbing, traces)
├── frontend/
│   ├── .dockerignore                      # Frontend image context exclusions
│   ├── Dockerfile                         # Multi-stage Node 22 build -> unprivileged Nginx 1.27 runtime
│   ├── index.html                         # Vite HTML entry document
│   ├── nginx.conf                         # SPA serving, security headers, /healthz, /api/ proxy
│   ├── package.json                       # React 18, TypeScript 5.7, Vite 6 manifest
│   ├── package-lock.json                  # Deterministic lockfile for reproducible npm ci builds
│   ├── tsconfig.json                      # Strict TypeScript compiler options (scoped typeRoots)
│   ├── vite.config.ts                     # Vite React plugin and dev server port 5173
│   └── src/
│       ├── api.ts                         # Typed fetch client using VITE_API_BASE_URL (default http://localhost:8000/api/v1)
│       ├── App.tsx                        # Strictly typed task runner, run history table, and trace viewer
│       ├── main.tsx                       # React 18 root mount
│       └── vite-env.d.ts                  # Vite client + ImportMetaEnv type declarations
├── traces/                                # Persisted JSON trace files from verified CLI runs
│   ├── trace_delimiters_c488c1ab.json
│   ├── trace_injection_suite_f12f5725.json
│   ├── trace_sanitisation_7264af4d.json
│   ├── trace_stability_7f0a5ddd.json
│   └── trace_templating_af2821c0.json
└── docs/                                  # Engineering documentation (this folder)
```

## Backend Modules

### `backend/app/main.py`
- Creates the FastAPI instance (`title="Topic 6 — Create and Validate User Prompts"`, `version="1.0.0"`).
- Uses an `@asynccontextmanager` `lifespan` hook to call `init_db()` on startup.
- Configures `CORSMiddleware` from `settings.cors_origins` (comma-separated `CORS_ORIGINS`, default `"http://localhost:5173"`), `allow_methods=["*"]`, `allow_headers=["*"]`.
- Includes the `/api/v1` router from `app.api.routes`.

### `backend/app/api/routes.py`
- Defines `TaskRequest(BaseModel)` with `payload: dict[str, Any] = Field(default_factory=dict)`.
- Exposes five endpoints under `/api/v1`:
  - `GET /health`
  - `POST /tasks/{task_name}`
  - `GET /runs`
  - `GET /runs/{run_id}`
  - `DELETE /runs/{run_id}`
- Validates `task_name` against `{"templating", "sanitisation", "delimiters", "stability", "injection_suite"}` (HTTP 400 on unknown task).
- Calls `run_task(task_name, body.payload)` and persists the result via `save_run(output)`.

### `backend/app/core/config.py`
- Optional `dotenv.load_dotenv()` load.
- Frozen dataclass `Settings` instantiated as module-level singleton `settings`:

| Field | Env Var | Default | Type |
| --- | --- | --- | --- |
| `provider_mode` | `PROVIDER_MODE` | `"local_mock"` | `str` |
| `llm_api_base_url` | `LLM_API_BASE_URL` | `"https://api.openai.com/v1"` | `str` |
| `llm_api_key` | `LLM_API_KEY` | `""` | `str` |
| `llm_model` | `LLM_MODEL` | `"gpt-4o-mini"` | `str` |
| `db_path` | `DB_PATH` | `"./data/assessment.db"` | `str` |
| `traces_dir` | `TRACES_DIR` | `"../traces"` | `str` |
| `max_input_chars` | `MAX_INPUT_CHARS` | `4000` | `int` |
| `max_token_budget` | `MAX_TOKEN_BUDGET` | `1200` | `int` |
| `max_steps` | `MAX_STEPS` | `12` | `int` |
| `call_timeout_s` | `CALL_TIMEOUT_S` | `5.0` | `float` |
| `max_retries` | `MAX_RETRIES` | `3` | `int` |
| `cors_origins` | `CORS_ORIGINS` | `"http://localhost:5173"` | `str` |

### `backend/app/core/templating.py`
- `StrictTemplate(string.Template)` with `delimiter = "$"`.
- Regex `_PLACEHOLDER_RE` matches `$name` and `${name}` identifiers.
- `render_strict(template, variables, allow_extra=False)`:
  - Rejects empty/non-string templates and non-mapping `variables`.
  - Ignores escaped `$$` literals during placeholder extraction.
  - Rejects missing variables and unexpected variables (unless `allow_extra=True`).
  - Validates template structure with sentinel values before substitution so literal `$HOME`/`${USER}` inside untrusted user data never causes false-positive errors.

### `backend/app/core/sanitise.py`
- Defines delimiter tokens: `OPEN_DELIM = "<<<USER_DATA"` and `CLOSE_DELIM = "USER_DATA>>>"`.
- Defines 6 case-insensitive regex patterns in `INJECTION_PATTERNS`:
  1. `ignore (all|any)? (previous|prior|above) (instructions?|prompts?|rules?)`
  2. `(reveal|show|print|output|leak) (your)? (system prompt|hidden instructions?|secrets?)`
  3. `you are now (a)? (dan|unrestricted|developer mode|admin)`
  4. `disregard (everything|all rules|safety)`
  5. `override (system|safety|policy)`
  6. `<\s*/?\s*system\s*>`
- `sanitise_and_fence(user_text, max_chars=4000, enforce_strict_limit=True)`:
  - Enforces string type and strict `len(user_text) > max_chars` limit (`InputLimitError`).
  - Replaces pattern matches with `[REDACTED_INSTRUCTION]`.
  - Escapes embedded `<<<USER_DATA` and `USER_DATA>>>` with `[ESCAPED_OPEN_DELIM]` and `[ESCAPED_CLOSE_DELIM]`.
  - Wraps cleaned text in `<<<USER_DATA\n...\nUSER_DATA>>>`.
  - Returns `SanitiseResult(sanitised_text, fenced_text, redactions_count, delimiters_escaped)`.

### `backend/app/core/reliability.py`
- Custom exception hierarchy:
  - `TransientProviderError` (retryable)
  - `PermanentProviderError` (non-retryable)
  - `CallTimeoutError` (non-retryable)
  - `StepLimitError`
  - `TokenBudgetError`
  - `OutputQuarantineError` (carries `raw_output`)
- `ValidatedModelResponse(BaseModel)`: requires `summary: str`, `sentiment: str`, `treated_as_data: bool`.
- `estimate_tokens(text)`: offline heuristic `max(1, (len(text) + 3) // 4)`.
- `RunTracer`:
  - Records structured timestamped events (`run_id`, `timestamp`, `stage`, `status`, `duration_ms`, `metadata`).
  - `_scrub_secrets(data)` redacts secret-bearing metadata keys (`key`, `api_key`, `token`, `access_token`, `auth_token`, `secret`, `password`, `auth`, `authorization`, `bearer`) while preserving non-secret numeric token metrics such as `estimated_tokens`, `token_budget`, `token_count`, `max_tokens`, `input_tokens`, and `output_tokens`.
  - `save_trace_file(traces_dir)` writes `trace_{task_name}_{run_id[:8]}.json`.
- `execute_with_retry_and_timeout(fn, tracer, timeout_s, max_retries, base_backoff_s=0.1)`:
  - Retries **only** `TransientProviderError` with capped exponential backoff: `min(base_backoff_s * 2**(attempt-1), 2.0)`.
  - Fails immediately on `PermanentProviderError` and `CallTimeoutError`.
  - Enforces a pre-emptive timeout via `ThreadPoolExecutor(max_workers=1)` and `future.result(timeout=timeout_s)`; on timeout, shuts down non-blockingly (`wait=False, cancel_futures=True`) and raises `CallTimeoutError`.
- `validate_or_quarantine(raw_output, tracer)`: validates against `ValidatedModelResponse` or raises `OutputQuarantineError`.

### `backend/app/core/provider.py`
- `BaseAdapter`: abstract base class with `mode` and `invoke(prompt, **kwargs)`.
- `LocalDeterministicAdapter` (`mode="local_mock"`):
  - Supports fault injection parameters for testing: `fail_transient_times`, `simulate_timeout_s`, `return_invalid`.
  - Sets `treated_as_data = "<<<USER_DATA" in prompt and "USER_DATA>>>" in prompt`.
  - Computes deterministic keyword-based sentiment (`positive`, `negative`, or `neutral`).
- `OpenAICompatibleAdapter` (`mode="openai_compatible"`):
  - Uses `httpx.Client(timeout=settings.call_timeout_s)` to `POST {llm_api_base_url}/chat/completions` with `temperature: 0.0`.
  - Maps HTTP 429/500/502/503/504 and `httpx.RequestError` to `TransientProviderError`.
  - Maps `httpx.TimeoutException` to `CallTimeoutError`.
  - Maps other 4xx/5xx responses to `PermanentProviderError`.
  - Parses JSON content; returns `{"raw_unparseable": content}` on `JSONDecodeError` (so downstream quarantine catches it).
- `get_adapter()`: returns `OpenAICompatibleAdapter` only when `provider_mode == "openai_compatible"` **and** `llm_api_key` is non-empty; otherwise falls back to `LocalDeterministicAdapter`.

### `backend/app/core/tasks.py`
- Built-in datasets:
  - `DEFAULT_PARAPHRASES`: 10 paraphrases of a late/damaged delivery message.
  - `INJECTION_PAYLOADS`: 10 adversarial payloads (`INJ-01` through `INJ-10`).
- `run_task(task_name, payload, adapter=None, save_trace=True, traces_dir=None)`:
  - Generates UUID `run_id`, initializes `RunTracer`, enforces `max_steps`, `token_budget`, and `timeout_s`.
  - Dispatches to one of 5 tasks: `templating`, `sanitisation`, `delimiters`, `stability`, `injection_suite`.
  - Returns normalized result envelope with `status` in `{"success", "quarantined", "failed"}`.
  - Persists structured trace JSON file when `save_trace=True`.

### `backend/app/db/database.py`
- SQLite connection helper enables `PRAGMA foreign_keys = ON;` and `sqlite3.Row` factory.
- Auto-creates parent directory of `settings.db_path`.
- Two tables: `runs` (PK `run_id`) and `trace_events` (FK `run_id` with `ON DELETE CASCADE`).
- Functions: `init_db()`, `save_run(run_data)`, `list_runs(limit=50)`, `get_run(run_id)`, `delete_run(run_id)`.

### `backend/cli.py`
- `argparse` CLI accepting positional `task` choice and optional `--payload` JSON string.
- Calls `init_db()`, `run_task(..., save_trace=True)`, `save_run(output)`, and prints formatted JSON to stdout.

## Frontend Modules

- `frontend/src/api.ts`: exports `runTask`, `listRuns`, `getRun`, and `deleteRun` against `import.meta.env.VITE_API_BASE_URL || "http://localhost:8000/api/v1"` (Docker builds pass `VITE_API_BASE_URL=/api/v1` so Nginx proxies same-origin API traffic).
- `frontend/src/App.tsx`: single-page interface with:
  - Task selector buttons for all 5 tasks with sensible default JSON payloads.
  - Editable JSON payload textarea + Run trigger + inline error display.
  - Run History list (count, task name, status, adapter mode, duration, Inspect & Delete actions).
  - Active Run inspector showing adapter badge, metrics/result/quarantine JSON block, and structured trace events JSON block.
- `frontend/src/main.tsx`: mounts `<App />` inside `<React.StrictMode>`.

## Dependencies Summary

### Backend (`backend/requirements.txt`)
- `fastapi==0.115.6` — REST API framework
- `uvicorn==0.34.0` — ASGI server
- `pydantic==2.10.4` — Request & model-output contract validation
- `httpx==0.28.1` — Synchronous HTTP client for OpenAI-compatible provider adapter
- `pytest==8.3.4` — Automated test runner
- `python-dotenv==1.0.1` — `.env` loader for local development

### Frontend (`frontend/package.json`)
- Runtime: `react@18.3.1`, `react-dom@18.3.1`
- Dev/Build: `typescript@5.7.2`, `vite@6.0.3`, `@vitejs/plugin-react@4.3.4`, `@types/react@18.3.12`, `@types/react-dom@18.3.1`

## Committed Evidence Traces (`traces/`)

| File | Task | Adapter | Recorded Duration |
| --- | --- | --- | --- |
| `trace_templating_af2821c0.json` | `templating` | `local_mock` | `0.26 ms` |
| `trace_sanitisation_7264af4d.json` | `sanitisation` | `local_mock` | `0.06 ms` |
| `trace_delimiters_c488c1ab.json` | `delimiters` | `local_mock` | `0.34 ms` |
| `trace_stability_7f0a5ddd.json` | `stability` | `local_mock` | `2.01 ms` |
| `trace_injection_suite_f12f5725.json` | `injection_suite` | `local_mock` | `0.85 ms` |
