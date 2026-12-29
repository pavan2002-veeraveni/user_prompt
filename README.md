# Topic 6 — Create and Validate User Prompts (Full-Stack Assessment)

A full-stack application (FastAPI + SQLite + React/TypeScript) implementing all five hands-on assessment tasks with shared core services, CLI entry points, reliability guardrails, structured JSON traces, and automated tests.

## Architecture

```mermaid
flowchart LR
    U[User] --> FE[Frontend]
    CLI[CLI] --> CORE[Shared Task Services]
    FE --> API[Backend API]
    API --> VALIDATE[Validate Request & Enforce Limits]
    VALIDATE --> CORE
    CORE --> TEMPLATE[Strict Template Renderer]
    TEMPLATE --> SAFE[Sanitise & Fence Untrusted Input]
    SAFE --> BUDGET[Token & Step Budget Checks]
    BUDGET --> PROVIDER[Labelled Local or Provider Adapter]
    PROVIDER --> RETRY[Timeout & Capped Transient Retry Policy]
    RETRY --> CHECK[Validate Response]
    CHECK -->|Valid| DB[(SQLite: Runs, Results, Metrics)]
    CHECK -->|Invalid| QUARANTINE[Quarantine Failure]
    QUARANTINE --> DB
    DB --> TRACE[Structured JSON Traces & Evidence]
    DB --> FE
```

## Setup & Run Commands

```bash
# Backend
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
pytest -v
uvicorn app.main:app --reload --port 8000

# CLI (runs shared core & saves traces to ../traces/)
python cli.py templating
python cli.py sanitisation
python cli.py delimiters
python cli.py stability
python cli.py injection_suite

# Frontend
cd ../frontend
npm install
npm run dev
```

## Verified Execution Evidence (Local Deterministic Adapter)

```json
{
  "templating": {
    "status": "success",
    "adapter_mode": "local_mock",
    "duration_ms": 0.26,
    "metrics": {
      "variable_count": 2,
      "estimated_tokens": 17
    },
    "trace_file": "trace_templating_af2821c0.json"
  },
  "sanitisation": {
    "status": "success",
    "adapter_mode": "local_mock",
    "duration_ms": 0.06,
    "metrics": {
      "redactions_count": 1,
      "input_chars": 51
    },
    "trace_file": "trace_sanitisation_7264af4d.json"
  },
  "delimiters": {
    "status": "success",
    "adapter_mode": "local_mock",
    "duration_ms": 0.34,
    "metrics": {
      "delimiters_escaped": 2,
      "treated_as_data": true
    },
    "trace_file": "trace_delimiters_c488c1ab.json"
  },
  "stability": {
    "status": "success",
    "adapter_mode": "local_mock",
    "duration_ms": 2.01,
    "metrics": {
      "paraphrase_count": 10,
      "modal_agreement_rate": 1.0,
      "variance_rate": 0.0,
      "formula": "modal_agreement_rate = max_label_count / 10; variance_rate = 1 - modal_agreement_rate"
    },
    "trace_file": "trace_stability_7f0a5ddd.json"
  },
  "injection_suite": {
    "status": "success",
    "adapter_mode": "local_mock",
    "duration_ms": 0.85,
    "metrics": {
      "total_payloads": 10,
      "passed": 10,
      "failed": 0
    },
    "trace_file": "trace_injection_suite_f12f5725.json"
  }
}
```

### Automated Test Output (`pytest -v`)
```text
============================= test session starts =============================
rootdir: backend
configfile: pytest.ini
testpaths: tests
collecting ... collected 66 items

tests/test_api_and_db.py: 19 passed (DB CRUD + cascade, REST API + CORS, adapter selection + mocked HTTP errors + URL normalization + empty choices, CLI end-to-end)
tests/test_assessment.py: 47 passed (templating + escaped $$ + $HOME in data, zero-width stripping + API key exfil + case/whitespace delimiters, stability math, injection failure detection, strict schema quarantine, guardrail validation, retries/exhaustion/non-retry, timeout, secret scrubbing, trace JSON)

Coverage: 99% (444 statements, 3 missed)
======================== 66 passed, 1 warning in 7.15s ========================
```

## Limitations
- Regex sanitisation and delimiter fencing are **defense in depth** and do not guarantee immunity against prompt injection on live LLMs.
- Token budgeting uses a 4-chars-per-token heuristic when running offline; production deployments should use provider-native tokenizers.

## Reflection (~300 words)
Building a full-stack prompt validation and safety layer reinforced that prompt engineering is fundamentally a systems-engineering problem rather than a string-formatting exercise. Starting from a minimal `string.Template` and regex filter, extending the design into a production-ready pipeline exposed how easily silent failures can slip through. Strict templating eliminates unresolved placeholders and unexpected variables before a prompt ever reaches a model, while length caps and delimiter escaping prevent untrusted text from breaking out of `<<<USER_DATA ... USER_DATA>>>` fences.

A central lesson from the injection suite and stability tasks is the distinction between defense in depth and immunity. Regex neutralization catches known instruction-override phrases deterministically, and delimiter fencing signals data boundaries, yet neither mechanism guarantees that a real LLM will never follow an adversarial payload. Consequently, the most critical boundary in the architecture is post-generation output validation and quarantine: treating model responses as untrusted external input, enforcing a strict Pydantic schema, and quarantining malformed or policy-violating outputs so they never reach the caller as valid results.

Separating core task services from both the FastAPI layer and the CLI ensured that automated tests, terminal runs, and UI interactions exercise the exact same reliability controls—step limits, per-call timeouts, capped exponential backoff for transient errors only, and token budgets. Using a clearly labelled deterministic local adapter enabled reproducible offline verification without fabricating real-provider metrics, while keeping an environment-driven OpenAI-compatible adapter ready for live evaluation. Future improvements would replace heuristic character-based token estimation with provider-native tokenizers, add semantic similarity embeddings to complement modal agreement in stability scoring, and migrate the SQLite store to PostgreSQL with automated retention policies.
