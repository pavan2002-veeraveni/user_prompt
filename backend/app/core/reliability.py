import json
import os
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeoutError
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Literal, TypeVar
from pydantic import BaseModel, Field, StrictBool, ValidationError

T = TypeVar("T")

class TransientProviderError(RuntimeError):
    """Retryable transient error (e.g., 429, 503, temporary network glitch)."""

class PermanentProviderError(RuntimeError):
    """Non-retryable error (e.g., 400, 401)."""

class CallTimeoutError(TimeoutError):
    """Raised when a provider call exceeds the per-call timeout."""

class StepLimitError(RuntimeError):
    """Raised when a task exceeds its hard step/API-hop cap."""

class TokenBudgetError(ValueError):
    """Raised when estimated tokens exceed the configured budget."""

class OutputQuarantineError(ValueError):
    """Raised when model output fails contract validation and is quarantined."""
    def __init__(self, message: str, raw_output: Any):
        super().__init__(message)
        self.raw_output = raw_output

class ValidatedModelResponse(BaseModel):
    summary: str = Field(min_length=1, max_length=2000)
    sentiment: Literal["positive", "neutral", "negative"]
    treated_as_data: StrictBool

def estimate_tokens(text: str) -> int:
    """Documented heuristic: ~4 characters per token (ceiling)."""
    return max(1, (len(text) + 3) // 4)

class RunTracer:
    def __init__(self, run_id: str, task_name: str, adapter_mode: str):
        self.run_id = run_id
        self.task_name = task_name
        self.adapter_mode = adapter_mode
        self.events: list[dict[str, Any]] = []

    def record(self, stage: str, status: str, duration_ms: float = 0.0, metadata: dict[str, Any] | None = None) -> None:
        safe_meta = self._scrub_secrets(metadata or {})
        self.events.append({
            "run_id": self.run_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "stage": stage,
            "status": status,
            "duration_ms": round(duration_ms, 2),
            "metadata": safe_meta,
        })

    @staticmethod
    def _scrub_secrets(data: dict[str, Any]) -> dict[str, Any]:
        non_secret_keys = {"estimated_tokens", "token_budget", "token_count", "max_tokens", "input_tokens", "output_tokens"}
        secret_tokens = {"key", "api_key", "token", "access_token", "auth_token", "secret", "password", "auth", "authorization", "bearer"}
        scrubbed = {}
        for k, v in data.items():
            k_lower = k.lower()
            parts = set(k_lower.replace("-", "_").split("_"))
            if k_lower not in non_secret_keys and (k_lower in secret_tokens or bool(parts & secret_tokens)):
                scrubbed[k] = "[REDACTED_SECRET]"
            else:
                scrubbed[k] = v
        return scrubbed

    def save_trace_file(self, traces_dir: str) -> str:
        Path(traces_dir).mkdir(parents=True, exist_ok=True)
        path = os.path.join(traces_dir, f"trace_{self.task_name}_{self.run_id[:8]}.json")
        payload = {
            "run_id": self.run_id,
            "task_name": self.task_name,
            "adapter_mode": self.adapter_mode,
            "events": self.events,
        }
        with open(path, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2)
        return path

def execute_with_retry_and_timeout(
    fn: Callable[[], T],
    tracer: RunTracer,
    timeout_s: float,
    max_retries: int,
    base_backoff_s: float = 0.1,
) -> T:
    """Executes fn with capped exponential backoff for TransientProviderError only."""
    attempt = 0
    while True:
        attempt += 1
        start = time.perf_counter()
        try:
            executor = ThreadPoolExecutor(max_workers=1)
            future = executor.submit(fn)
            try:
                result = future.result(timeout=timeout_s)
            except FutureTimeoutError as exc:
                executor.shutdown(wait=False, cancel_futures=True)
                elapsed_s = time.perf_counter() - start
                tracer.record("provider_call", "timeout", elapsed_s * 1000, {"attempt": attempt, "timeout_s": timeout_s})
                raise CallTimeoutError(f"Call exceeded timeout of {timeout_s}s (took {elapsed_s:.2f}s).") from exc
            else:
                executor.shutdown(wait=True)
            elapsed_s = time.perf_counter() - start
            tracer.record("provider_call", "ok", elapsed_s * 1000, {"attempt": attempt})
            return result
        except TransientProviderError as exc:
            elapsed_ms = (time.perf_counter() - start) * 1000
            if attempt > max_retries:
                tracer.record("retry", "exhausted", elapsed_ms, {"attempt": attempt, "error": str(exc)})
                raise
            backoff = min(base_backoff_s * (2 ** (attempt - 1)), 2.0)
            tracer.record("retry", "retrying", elapsed_ms, {"attempt": attempt, "backoff_s": backoff, "error": str(exc)})
            time.sleep(backoff)
        except (PermanentProviderError, CallTimeoutError):
            raise

def validate_or_quarantine(raw_output: dict[str, Any], tracer: RunTracer) -> ValidatedModelResponse:
    start = time.perf_counter()
    try:
        validated = ValidatedModelResponse.model_validate(raw_output)
        tracer.record("output_validation", "valid", (time.perf_counter() - start) * 1000)
        return validated
    except ValidationError as exc:
        tracer.record("quarantine", "quarantined", (time.perf_counter() - start) * 1000, {"reason": str(exc)})
        raise OutputQuarantineError("Model output failed schema validation and was quarantined.", raw_output) from exc
