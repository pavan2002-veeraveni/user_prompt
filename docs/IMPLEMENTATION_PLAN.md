# Implementation Plan

This document tracks the completed implementation phases of **Topic 6 — Create and Validate User Prompts**, the containerization & CI/CD delivery phase, and the recommended roadmap for taking the system from assessment-grade to full production readiness.

## Phase Summary

| Phase | Scope | Status |
| --- | --- | --- |
| Phase 1 | Core prompt validation & safety library (`templating`, `sanitise`, `reliability`) | Completed |
| Phase 2 | Provider adapters (`LocalDeterministicAdapter`, `OpenAICompatibleAdapter`) & 5-task orchestrator | Completed |
| Phase 3 | SQLite persistence, FastAPI `/api/v1` service, CLI runner & React/TypeScript UI | Completed |
| Phase 4 | Automated `pytest` suite (13 tests) & verified JSON execution traces | Completed |
| Phase 5 | Exact Dockerfiles, Nginx config, Docker Compose stack & `.dockerignore` files | Completed |
| Phase 6 | Single unified GitHub Actions CI/CD pipeline (`.github/workflows/ci-cd.yml`) | Completed |
| Phase 7 | Engineering documentation suite (`docs/*.md`) | Completed |
| Phase 8 | P0 correctness, config externalization, pre-emptive timeout, pytest config & README update | Completed |
| Phase 9 | Security, observability, lockfile & scalability hardening | Planned |

---

## Completed Phases (1–7)

### Phases 1–4: Application Core, Interfaces & Verification
- Built strict `$placeholder` template engine rejecting missing, unexpected, and malformed variables.
- Built defense-in-depth sanitiser (`INJECTION_PATTERNS`, `max_chars` enforcement, delimiter escaping, `<<<USER_DATA ... USER_DATA>>>` fencing).
- Built reliability layer: token heuristic, step cap, timeout guard, capped exponential backoff for transient errors only, secret-scrubbing `RunTracer`, and Pydantic output quarantine.
- Implemented all 5 tasks (`templating`, `sanitisation`, `delimiters`, `stability`, `injection_suite`) behind shared `run_task()`.
- Added SQLite persistence (`runs`, `trace_events`), FastAPI CRUD/execution routes, `cli.py`, React/TypeScript UI, and 13 `pytest` tests.
- Generated verified JSON trace artifacts in `traces/` under `local_mock`.

### Phase 5: Containerization
- `backend/Dockerfile`: multi-stage `python:3.12-slim` venv build, non-root `appuser` (UID 1001), stdlib Python healthcheck on `/api/v1/health`, `/app/data` and `/app/traces` directories.
- `frontend/Dockerfile` + `frontend/nginx.conf`: multi-stage `node:22-alpine` build (supports both `npm ci` when lockfile exists and `npm install` currently) → `nginxinc/nginx-unprivileged:1.27-alpine` runtime on port `8080`, security headers, `/healthz`, SPA fallback, `/api/` reverse proxy to `backend:8000`.
- `docker-compose.yml`: orchestrates `backend` (`8000:8000`), `frontend` (`5173:8080` matching CORS origin), named SQLite volume `topic6_backend_data`, `./traces` bind mount, and optional `cli` profile.
- `.dockerignore` files at root, `backend/`, and `frontend/`.

### Phase 6: Single CI/CD Pipeline
- Created `.github/workflows/ci-cd.yml` unifying CI, Docker smoke testing, GHCR publishing, and webhook-based CD deployment:
  1. `backend-ci`: Python 3.12 syntax check, `pytest -v` with JUnit XML, and all 5 CLI smoke checks.
  2. `frontend-ci`: Node 22 install, `tsc --noEmit`, `vite build`, dist artifact upload.
  3. `docker-verify`: Compose validation, Buildx cached image builds, live Compose stack boot + API/DB/UI/proxy/CLI smoke assertions.
  4. `publish-images`: pushes immutable `sha-<7>` and branch/semver tags to GHCR on non-PR events.
  5. `deploy`: production environment job triggering `DEPLOY_WEBHOOK_URL` when configured, or publishing a release summary otherwise.

### Phase 7: Documentation
- Created `docs/` with `README.md`, `CODEBASE.md`, `SYSTEM_DESIGN.md`, `IMPLEMENTATION_PLAN.md`, `API_REFERENCE.md`, `DOCKER_AND_CICD.md`, and `TESTING_AND_OPERATIONS.md`.

---

## Phase 8: Production Hardening Roadmap (Planned)

Prioritized tasks to elevate this assessment app to full production standards:

### P0 — Correctness & Reproducibility Fixes (Completed)
1. **Fixed `RunTracer._scrub_secrets` over-redaction**: Preserves `estimated_tokens`, `token_budget`, `token_count`, `max_tokens`, `input_tokens`, and `output_tokens` while still redacting secret keys (`api_key`, `auth_token`, `secret`, `password`, etc.). Covered by `test_secret_scrubbing_preserves_estimated_tokens`.
2. **Externalized Frontend API URL & CORS Origins**: `frontend/src/api.ts` reads `import.meta.env.VITE_API_BASE_URL` (default `http://localhost:8000/api/v1` locally, `/api/v1` in Docker builds via build arg). Backend `CORS_ORIGINS` is env-driven in `config.py` / `main.py` / `.env.example` / `docker-compose.yml`.
3. **Added `backend/pytest.ini`**: Configures `pythonpath = .` and `testpaths = tests` so bare `pytest -v` passes directly (14 passed).
4. **Added Pre-emptive Provider Timeout**: `execute_with_retry_and_timeout()` wraps callables in `ThreadPoolExecutor(max_workers=1)` with `future.result(timeout=timeout_s)` and non-blocking shutdown on timeout.
5. **Populated `README.md` test output block**: Recorded verified 14/14 passing `pytest -v` output.

6. **Committed `frontend/package-lock.json` & fixed TypeScript resolution**: Installed dependencies, generated `package-lock.json` for deterministic `npm ci` builds, added explicit `ImportMetaEnv` typing in `vite-env.d.ts`, scoped `typeRoots` to `["./node_modules/@types"]`, and removed `any` types in `api.ts`/`App.tsx`. Verified `npx tsc --noEmit` and `npm run build` (`vite build` 0.98s).

### P1 — Security & Observability
5. **Authentication, Rate Limiting & CSRF/CORS Tightening**:
   - Require API key / OAuth2 Bearer auth on `/api/v1/tasks/*` and `/api/v1/runs/*` (keep `/api/v1/health` public).
   - Add per-client rate limiting to protect token spend on `openai_compatible` mode.
6. **Container Security Scanning in CI**:
   - Add Trivy or Grype scan steps in `docker-verify` before `publish-images` to block CRITICAL CVEs.
7. **Content-Security-Policy (CSP) Header**:
   - Add a strict CSP in `frontend/nginx.conf` once inline styles or external assets are finalized.
8. **Structured JSON Logging & Metrics**:
   - Emit structured logs with `run_id` correlation and expose Prometheus metrics (latency histograms, quarantine rate, retry count, token budget rejections).

### P2 — Scalability & Evaluation Quality
9. **Provider-Native Tokenization**:
   - Replace `ceil(len/4)` heuristic with `tiktoken` or provider usage metadata when running against live LLMs.
10. **Migrate SQLite → PostgreSQL**:
    - Introduce SQLAlchemy + Alembic migrations, connection pooling, and automated run/trace retention policies.
11. **Semantic Stability Evaluation**:
    - Complement exact modal sentiment agreement with embedding similarity or LLM-as-a-judge checks.
12. **Live Adversarial Evaluation Suite**:
    - Expand `INJECTION_PAYLOADS` with multi-turn, encoded (Base64/hex), multilingual, and indirect prompt injection test cases evaluated against live models in a scheduled nightly job.
