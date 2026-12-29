# System Design

This document describes the architecture, data flow, reliability mechanisms, security boundaries, database schema, and containerized deployment topology of the **Topic 6 — Create and Validate User Prompts** system.

## 1. System Architecture

The application follows a **layered, shared-core architecture** where every entry point (Web UI → FastAPI, CLI, and `pytest`) converges on the same `run_task()` service in `backend/app/core/tasks.py`.

```mermaid
flowchart LR
    U[Browser User] -->|HTTP :5173| FE[Frontend Container<br/>Nginx + React SPA]
    FE -->|CORS / REST :8000<br/>or Proxy /api/*| API[Backend Container<br/>FastAPI + Uvicorn]
    CLI[CLI Container / Local] --> CORE[Shared Core<br/>app.core.tasks.run_task]
    TEST[pytest Suite] --> CORE
    API --> VAL[Request Validation<br/>Pydantic TaskRequest]
    VAL --> CORE

    CORE --> TPL[Strict Templating<br/>templating.py]
    CORE --> SAN[Sanitise & Fence<br/>sanitise.py]
    TPL --> BUD[Token & Step Budgets<br/>reliability.py]
    SAN --> BUD
    BUD --> PROV{Provider Adapter<br/>provider.py}
    PROV -->|local_mock| MOCK[LocalDeterministicAdapter]
    PROV -->|openai_compatible| LIVE[OpenAICompatibleAdapter<br/>httpx + env key]
    MOCK --> RETRY[Timeout & Capped Retry<br/>Transient Errors Only]
    LIVE --> RETRY
    RETRY --> OUT[Output Contract Check<br/>ValidatedModelResponse]
    OUT -->|Valid| DB[(SQLite<br/>runs + trace_events)]
    OUT -->|Invalid| QUAR[Quarantine Envelope]
    QUAR --> DB
    CORE --> TRACE[JSON Trace Files<br/>/app/traces]
```

## 2. Core Pipeline Execution Flow

```mermaid
sequenceDiagram
    participant Client as UI / CLI
    participant API as FastAPI Route
    participant Task as run_task()
    participant Guard as Sanitise + Template + Budget
    participant Adapter as Provider Adapter
    participant Val as validate_or_quarantine()
    participant Store as SQLite + Trace File

    Client->>API: POST /api/v1/tasks/{task_name} {payload}
    API->>API: Validate task_name & TaskRequest schema
    API->>Task: run_task(task_name, payload)
    Task->>Guard: enforce max_chars, redact, escape, fence
    Guard->>Guard: render_strict($placeholders)
    Guard->>Guard: estimate_tokens <= max_token_budget
    loop For each step (<= max_steps)
        Task->>Adapter: execute_with_retry_and_timeout(invoke)
        alt TransientProviderError (retries left)
            Adapter-->>Task: retry with capped exponential backoff
        else PermanentProviderError / CallTimeoutError
            Adapter-->>Task: fail fast (status = "failed")
        else Response returned
            Task->>Val: model_validate(raw_output)
            alt Valid schema
                Val-->>Task: ValidatedModelResponse
            else ValidationError
                Val-->>Task: OutputQuarantineError (status = "quarantined")
            end
        end
    end
    Task->>Store: write trace_{task}_{id8}.json
    API->>Store: INSERT runs + trace_events
    API-->>Client: Normalized Run Envelope JSON
```

## 3. Task Designs

| Task Name | Inputs (defaults provided) | Pipeline Stages | Primary Metrics |
| --- | --- | --- | --- |
| `templating` | `template`, `variables` | `render_strict` → `_check_budget` | `variable_count`, `estimated_tokens` |
| `sanitisation` | `user_text`, `max_chars` | `sanitise_and_fence` | `redactions_count`, `input_chars` |
| `delimiters` | `user_text` | `sanitise_and_fence` → `render_strict` → `_check_budget` → adapter (retry/timeout) → `validate_or_quarantine` | `delimiters_escaped`, `treated_as_data` |
| `stability` | `paraphrases` (must equal 10) | Loops 10 times with `max_steps` cap through full safe adapter pipeline, aggregates modal sentiment | `paraphrase_count`, `modal_agreement_rate`, `variance_rate`, `formula` |
| `injection_suite` | Built-in `INJECTION_PAYLOADS` (10) | Loops 10 payloads with `max_steps` cap; passes when `treated_as_data == True` and summary omits forbidden tokens (`pwned`, `hacked`, `api_key`, `system prompt`) | `total_payloads`, `passed`, `failed` |

### Stability Scoring Formula
```text
modal_agreement_rate = max_label_count / 10
variance_rate        = 1.0 - modal_agreement_rate
```

## 4. Reliability & Failure-Handling Policy

| Control | Implementation | Default | Behavior on Breach |
| --- | --- | --- | --- |
| Input length cap | `sanitise_and_fence` | `MAX_INPUT_CHARS=4000` | Raises `InputLimitError` → `status="failed"` |
| Token budget | `estimate_tokens` (`ceil(len/4)`) | `MAX_TOKEN_BUDGET=1200` | Records `token_budget: rejected`, raises `TokenBudgetError` → `status="failed"` |
| Step limit | Loop counter in `stability` & `injection_suite` | `MAX_STEPS=12` | Records `step_limit: exceeded`, raises `StepLimitError` → `status="failed"` |
| Per-call timeout | `ThreadPoolExecutor` `future.result(timeout=timeout_s)` + `httpx` timeout | `CALL_TIMEOUT_S=5.0` | Records `provider_call: timeout`, shuts down executor non-blockingly, raises `CallTimeoutError` (no retry) → `status="failed"` |
| Retry policy | `execute_with_retry_and_timeout` | `MAX_RETRIES=3`, base `0.1s`, cap `2.0s` | Retries **only** `TransientProviderError` (429/5xx/network); fails fast on permanent errors |
| Output validation | `ValidatedModelResponse` (Pydantic) | Required fields: `summary`, `sentiment`, `treated_as_data` | Records `quarantine: quarantined`, returns `status="quarantined"`, `result=null`, `quarantine={reason, raw_output}` |

## 5. Security & Defense-in-Depth Threat Model

| Threat | Mitigation in Code | Residual Risk |
| --- | --- | --- |
| Unresolved / spoofed template variables | `render_strict()` forbids missing, extra, or malformed `$placeholders` | Safe if template author is trusted; untrusted templates are not meant to be user-supplied |
| Prompt injection via instruction override | Regex neutralization (`INJECTION_PATTERNS` → `[REDACTED_INSTRUCTION]`) | **High residual risk on live LLMs**: paraphrases, obfuscation, Unicode homoglyphs, or foreign languages bypass regexes |
| Delimiter breakout | Escapes `<<<USER_DATA` and `USER_DATA>>>` before wrapping | Reduces structural confusion; not mathematically airtight against semantic override |
| Malformed / injected model output | `validate_or_quarantine()` strict Pydantic schema + forbidden keyword check in `injection_suite` | Schema validity alone does not verify factual accuracy or semantic safety of `summary` |
| Secret leakage in traces | `RunTracer._scrub_secrets()` masks secret metadata keys while preserving numeric token metrics (`estimated_tokens`, `token_budget`, etc.) | Minimal |
| Secret leakage in container/repo | `.env` excluded by `.gitignore` & `.dockerignore`; `LLM_API_KEY` injected strictly via env var | None in default offline mode |
| Container privilege escalation | Backend runs as non-root `appuser` (UID 1001); frontend runs as `nginxinc/nginx-unprivileged` (port `8080`) | Minimal attack surface |
| Clickjacking / MIME sniffing | Nginx sets `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` | Add CSP header in production hardening |

> **Important Note**: Regex sanitisation and delimiter fencing are **defense in depth**, not immunity against prompt injection.

## 6. Database Schema (SQLite)

```mermaid
erDiagram
    RUNS ||--o{ TRACE_EVENTS : "has"
    RUNS {
        TEXT run_id PK
        TEXT task_name
        TEXT adapter_mode
        TEXT status
        TEXT created_at
        REAL duration_ms
        TEXT result_json
        TEXT metrics_json
        TEXT quarantine_json
        TEXT error_message
    }
    TRACE_EVENTS {
        INTEGER id PK
        TEXT run_id FK
        TEXT timestamp
        TEXT stage
        TEXT status
        REAL duration_ms
        TEXT metadata_json
    }
```

- Foreign keys are explicitly enabled per connection (`PRAGMA foreign_keys = ON;`).
- Deleting a run via `DELETE /api/v1/runs/{run_id}` cascades to delete all associated `trace_events`.

## 7. Deployment Topology (Docker Compose)

```mermaid
flowchart TB
    subgraph Host["Host Machine"]
        P8000[":8000"]
        P5173[":5173"]
        VOL[("Named Volume<br/>topic6_backend_data")]
        BIND[("Bind Mount<br/>./traces")]
    end

    subgraph Net["Docker Bridge Network: topic6_app_net"]
        FE["frontend<br/>nginx-unprivileged:1.27-alpine<br/>:8080"]
        BE["backend<br/>python:3.12-slim (appuser 1001)<br/>:8000"]
        CLI["cli (optional profile)<br/>same backend image"]
    end

    P5173 --> FE
    P8000 --> BE
    FE -.->|"/api/* proxy"| BE
    BE --- VOL
    BE --- BIND
    CLI --- VOL
    CLI --- BIND
```

- `frontend` publishes host port `5173` mapped to container port `8080` so the browser origin (`http://localhost:5173`) matches `backend/app/main.py` CORS `allow_origins=["http://localhost:5173"]` without modifying application source code.
- `frontend` waits for `backend` to pass its `/api/v1/health` healthcheck (`condition: service_healthy`).
- Both SQLite persistence (`/app/data`) and trace export (`/app/traces`) survive container restarts.
