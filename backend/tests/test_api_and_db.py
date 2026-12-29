import json
import os
import subprocess
import sys
from dataclasses import replace
from pathlib import Path
from unittest.mock import MagicMock

import httpx
import pytest
from fastapi.testclient import TestClient

import app.core.provider as provider_mod
import app.core.tasks as tasks_mod
import app.db.database as db_mod
from app.core.config import settings
from app.core.provider import LocalDeterministicAdapter, OpenAICompatibleAdapter, get_adapter
from app.core.reliability import CallTimeoutError, PermanentProviderError, TransientProviderError
from app.core.tasks import run_task
from app.main import app


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Isolates SQLite DB path and traces directory per test."""
    db_file = tmp_path / "test_assessment.db"
    traces_dir = tmp_path / "traces"
    test_settings = replace(settings, db_path=str(db_file), traces_dir=str(traces_dir), provider_mode="local_mock", llm_api_key="")
    monkeypatch.setattr(db_mod, "settings", test_settings)
    monkeypatch.setattr(tasks_mod, "settings", test_settings)
    monkeypatch.setattr(provider_mod, "settings", test_settings)
    db_mod.init_db()
    return {"db_path": db_file, "traces_dir": traces_dir, "settings": test_settings}


# ---------------------------------------------------------------------------
# Database Layer Tests (SQLite + Cascade Delete)
# ---------------------------------------------------------------------------
def test_db_crud_and_cascade_delete(isolated_env):
    db_mod.init_db()  # idempotent check

    first = run_task("templating", {}, save_trace=False)
    second = run_task("sanitisation", {}, save_trace=False)
    db_mod.save_run(first)
    db_mod.save_run(second)

    runs = db_mod.list_runs(limit=10)
    assert len(runs) == 2
    assert runs[0]["run_id"] == second["run_id"]  # DESC by created_at

    limited = db_mod.list_runs(limit=1)
    assert len(limited) == 1

    detail = db_mod.get_run(first["run_id"])
    assert detail is not None
    assert detail["status"] == "success"
    assert detail["result"]["rendered_prompt"] == first["result"]["rendered_prompt"]
    assert len(detail["trace_events"]) == len(first["trace_events"])

    assert db_mod.get_run("missing-id") is None
    assert db_mod.delete_run("missing-id") is False
    assert db_mod.delete_run(first["run_id"]) is True
    assert db_mod.get_run(first["run_id"]) is None

    # Verify ON DELETE CASCADE cleared trace_events rows
    with db_mod._connect() as conn:
        remaining = conn.execute("SELECT COUNT(*) FROM trace_events WHERE run_id = ?", (first["run_id"],)).fetchone()[0]
    assert remaining == 0


# ---------------------------------------------------------------------------
# FastAPI REST API Tests
# ---------------------------------------------------------------------------
def test_api_health_and_cors(isolated_env):
    with TestClient(app) as client:
        resp = client.get("/api/v1/health", headers={"Origin": "http://localhost:5173"})
        assert resp.status_code == 200
        assert resp.json() == {"status": "ok", "adapter_mode": "local_mock"}
        assert resp.headers.get("access-control-allow-origin") == "http://localhost:5173"

        disallowed = client.get("/api/v1/health", headers={"Origin": "https://evil.example"})
        assert disallowed.headers.get("access-control-allow-origin") is None


def test_api_execute_list_inspect_and_delete_run(isolated_env):
    with TestClient(app) as client:
        exec_resp = client.post("/api/v1/tasks/injection_suite", json={"payload": {}})
        assert exec_resp.status_code == 200
        body = exec_resp.json()
        assert body["status"] == "success"
        assert body["metrics"]["passed"] == 10
        run_id = body["run_id"]

        list_resp = client.get("/api/v1/runs")
        assert list_resp.status_code == 200
        assert any(r["run_id"] == run_id for r in list_resp.json()["runs"])

        detail_resp = client.get(f"/api/v1/runs/{run_id}")
        assert detail_resp.status_code == 200
        assert detail_resp.json()["task_name"] == "injection_suite"

        del_resp = client.delete(f"/api/v1/runs/{run_id}")
        assert del_resp.status_code == 200
        assert del_resp.json() == {"deleted": True, "run_id": run_id}

        assert client.get(f"/api/v1/runs/{run_id}").status_code == 404
        assert client.delete(f"/api/v1/runs/{run_id}").status_code == 404


def test_api_validation_errors(isolated_env):
    with TestClient(app) as client:
        assert client.post("/api/v1/tasks/unsupported", json={"payload": {}}).status_code == 400
        assert client.post("/api/v1/tasks/templating", json={"payload": "not-an-object"}).status_code == 422


# ---------------------------------------------------------------------------
# Provider Adapter Selection & OpenAI-Compatible Error Mapping (Mocked HTTP)
# ---------------------------------------------------------------------------
def test_get_adapter_selection(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(provider_mod, "settings", replace(settings, provider_mode="local_mock", llm_api_key=""))
    assert isinstance(get_adapter(), LocalDeterministicAdapter)

    monkeypatch.setattr(provider_mod, "settings", replace(settings, provider_mode="openai_compatible", llm_api_key=""))
    assert isinstance(get_adapter(), LocalDeterministicAdapter)

    monkeypatch.setattr(provider_mod, "settings", replace(settings, provider_mode="openai_compatible", llm_api_key="sk-test"))
    assert isinstance(get_adapter(), OpenAICompatibleAdapter)


def test_openai_adapter_requires_api_key(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(provider_mod, "settings", replace(settings, provider_mode="openai_compatible", llm_api_key=""))
    with pytest.raises(PermanentProviderError, match="LLM_API_KEY"):
        OpenAICompatibleAdapter().invoke("hello")


def _mock_httpx_client(monkeypatch: pytest.MonkeyPatch, response=None, side_effect=None):
    mock_client = MagicMock()
    if side_effect is not None:
        mock_client.post.side_effect = side_effect
    else:
        mock_client.post.return_value = response
    mock_cm = MagicMock()
    mock_cm.__enter__.return_value = mock_client
    mock_cm.__exit__.return_value = False
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: mock_cm)


def test_openai_adapter_success_and_unparseable_json(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(provider_mod, "settings", replace(settings, provider_mode="openai_compatible", llm_api_base_url="https://api.example.com/v1/", llm_api_key="sk-test"))

    ok_resp = MagicMock(status_code=200)
    ok_resp.json.return_value = {"choices": [{"message": {"content": json.dumps({"summary": "ok", "sentiment": "neutral", "treated_as_data": True})}}]}
    mock_client = MagicMock()
    mock_client.post.return_value = ok_resp
    mock_cm = MagicMock()
    mock_cm.__enter__.return_value = mock_client
    mock_cm.__exit__.return_value = False
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: mock_cm)
    assert OpenAICompatibleAdapter().invoke("prompt")["treated_as_data"] is True
    # Confirm trailing slash was normalized (no '//chat/completions')
    called_url = mock_client.post.call_args[0][0]
    assert called_url == "https://api.example.com/v1/chat/completions"

    bad_json_resp = MagicMock(status_code=200, text="not json")
    bad_json_resp.json.return_value = {"choices": [{"message": {"content": "not json"}}]}
    _mock_httpx_client(monkeypatch, response=bad_json_resp)
    quarantined_run = run_task("delimiters", {"user_text": "hi"}, adapter=OpenAICompatibleAdapter(), save_trace=False)
    assert quarantined_run["status"] == "quarantined"
    assert quarantined_run["quarantine"]["raw_output"] == {"raw_unparseable": "not json"}

    empty_choices_resp = MagicMock(status_code=200, text='{"choices":[]}')
    empty_choices_resp.json.return_value = {"choices": []}
    _mock_httpx_client(monkeypatch, response=empty_choices_resp)
    quarantined_empty = run_task("delimiters", {"user_text": "hi"}, adapter=OpenAICompatibleAdapter(), save_trace=False)
    assert quarantined_empty["status"] == "quarantined"


@pytest.mark.parametrize("status_code", [429, 500, 502, 503, 504])
def test_openai_adapter_maps_transient_http_errors(monkeypatch: pytest.MonkeyPatch, status_code: int):
    monkeypatch.setattr(provider_mod, "settings", replace(settings, provider_mode="openai_compatible", llm_api_key="sk-test"))
    _mock_httpx_client(monkeypatch, response=MagicMock(status_code=status_code))
    with pytest.raises(TransientProviderError, match=str(status_code)):
        OpenAICompatibleAdapter().invoke("prompt")


@pytest.mark.parametrize("status_code", [400, 401, 403, 404])
def test_openai_adapter_maps_permanent_http_errors(monkeypatch: pytest.MonkeyPatch, status_code: int):
    monkeypatch.setattr(provider_mod, "settings", replace(settings, provider_mode="openai_compatible", llm_api_key="sk-test"))
    _mock_httpx_client(monkeypatch, response=MagicMock(status_code=status_code))
    with pytest.raises(PermanentProviderError, match=str(status_code)):
        OpenAICompatibleAdapter().invoke("prompt")


def test_openai_adapter_maps_timeout_and_network_errors(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(provider_mod, "settings", replace(settings, provider_mode="openai_compatible", llm_api_key="sk-test"))

    _mock_httpx_client(monkeypatch, side_effect=httpx.ReadTimeout("timeout"))
    with pytest.raises(CallTimeoutError):
        OpenAICompatibleAdapter().invoke("prompt")

    _mock_httpx_client(monkeypatch, side_effect=httpx.ConnectError("dns failure"))
    with pytest.raises(TransientProviderError, match="Transient network error"):
        OpenAICompatibleAdapter().invoke("prompt")


# ---------------------------------------------------------------------------
# CLI End-to-End Subprocess Tests
# ---------------------------------------------------------------------------
def test_cli_end_to_end_persists_db_and_trace(tmp_path: Path):
    backend_dir = Path(__file__).resolve().parent.parent
    env = os.environ.copy()
    env.update(
        {
            "PROVIDER_MODE": "local_mock",
            "DB_PATH": str(tmp_path / "cli.db"),
            "TRACES_DIR": str(tmp_path / "traces"),
        }
    )
    proc = subprocess.run(
        [sys.executable, "cli.py", "templating", "--payload", json.dumps({"template": "Hi $u", "variables": {"u": "QA"}})],
        cwd=backend_dir,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    output = json.loads(proc.stdout)
    assert output["status"] == "success"
    assert output["result"]["rendered_prompt"] == "Hi QA"
    assert Path(output["trace_path"]).exists()
    assert (tmp_path / "cli.db").exists()


def test_cli_rejects_invalid_task_choice():
    backend_dir = Path(__file__).resolve().parent.parent
    proc = subprocess.run([sys.executable, "cli.py", "bad_task"], cwd=backend_dir, capture_output=True, text=True, check=False)
    assert proc.returncode != 0
