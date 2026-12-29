# Topic 6 Documentation — Create and Validate User Prompts

This directory contains the engineering documentation for the **Topic 6 — Create and Validate User Prompts** full-stack application (`FastAPI` + `SQLite` + `React/TypeScript/Vite` + `Docker` + `GitHub Actions CI/CD`).

## Documentation Index

| Document | Purpose |
| --- | --- |
| [CODEBASE.md](./CODEBASE.md) | File-by-file codebase map, module responsibilities, dependencies, configuration, and trace evidence inventory |
| [SYSTEM_DESIGN.md](./SYSTEM_DESIGN.md) | High-level & component architecture, Mermaid diagrams, reliability controls, threat model, database schema, and deployment topology |
| [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) | Completed phases (Tasks 1–5, API, CLI, UI, Tests, Docker, CI/CD) and prioritized production hardening roadmap |
| [API_REFERENCE.md](./API_REFERENCE.md) | Exact REST API endpoints, task payload/response contracts, quarantine/failure schemas, and `curl` examples |
| [DOCKER_AND_CICD.md](./DOCKER_AND_CICD.md) | Multi-stage Dockerfiles, Nginx config, Docker Compose stack (including CLI profile), and the single GitHub Actions CI/CD pipeline |
| [TESTING_AND_OPERATIONS.md](./TESTING_AND_OPERATIONS.md) | Automated `pytest` coverage matrix, CLI smoke checks, runbook, backup/restore, provider switching, and known issues/limitations |

## Quick Start

```bash
# Run the full stack with Docker Compose
docker compose up --build -d

# Verify health
curl http://localhost:8000/api/v1/health
curl http://localhost:5173/healthz

# Open the UI
# http://localhost:5173

# Run a one-shot CLI task inside the backend container
docker compose --profile cli run --rm cli injection_suite
```

## Key Architecture Principles

1. **Shared Core Services**: The FastAPI backend, CLI runner, and `pytest` suite all invoke `app.core.tasks.run_task()`.
2. **Defense in Depth**: Strict `$placeholder` templating, length limits, regex instruction neutralization, and `<<<USER_DATA ... USER_DATA>>>` delimiter fencing reduce prompt-injection risk, but do **not** guarantee immunity against prompt injection on live LLMs.
3. **Output Quarantine**: Model outputs are treated as untrusted external input, validated with Pydantic (`ValidatedModelResponse`), and quarantined on schema failure.
4. **Reproducible Offline Mode**: `PROVIDER_MODE=local_mock` runs a clearly labelled deterministic adapter (`LocalDeterministicAdapter`) with no external API calls or credentials required.
