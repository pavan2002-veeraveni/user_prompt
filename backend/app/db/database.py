import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator
from ..core.config import settings

@contextmanager
def _connect() -> Iterator[sqlite3.Connection]:
    Path(os.path.dirname(settings.db_path) or ".").mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(settings.db_path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        with conn:
            yield conn
    finally:
        conn.close()

def init_db() -> None:
    with _connect() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS runs (
                run_id TEXT PRIMARY KEY,
                task_name TEXT NOT NULL,
                adapter_mode TEXT NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL,
                duration_ms REAL NOT NULL,
                result_json TEXT,
                metrics_json TEXT,
                quarantine_json TEXT,
                error_message TEXT
            );
            CREATE TABLE IF NOT EXISTS trace_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                stage TEXT NOT NULL,
                status TEXT NOT NULL,
                duration_ms REAL NOT NULL,
                metadata_json TEXT,
                FOREIGN KEY (run_id) REFERENCES runs(run_id) ON DELETE CASCADE
            );
        """)

def save_run(run_data: dict[str, Any]) -> None:
    init_db()
    with _connect() as conn:
        conn.execute(
            """INSERT INTO runs (run_id, task_name, adapter_mode, status, created_at, duration_ms, result_json, metrics_json, quarantine_json, error_message)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                run_data["run_id"],
                run_data["task_name"],
                run_data["adapter_mode"],
                run_data["status"],
                datetime.now(timezone.utc).isoformat(),
                run_data["duration_ms"],
                json.dumps(run_data.get("result")),
                json.dumps(run_data.get("metrics")),
                json.dumps(run_data.get("quarantine")),
                run_data.get("error"),
            ),
        )
        for ev in run_data.get("trace_events", []):
            conn.execute(
                """INSERT INTO trace_events (run_id, timestamp, stage, status, duration_ms, metadata_json)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (run_data["run_id"], ev["timestamp"], ev["stage"], ev["status"], ev["duration_ms"], json.dumps(ev["metadata"])),
            )

def list_runs(limit: int = 50) -> list[dict[str, Any]]:
    init_db()
    with _connect() as conn:
        rows = conn.execute(
            "SELECT run_id, task_name, adapter_mode, status, created_at, duration_ms FROM runs ORDER BY created_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
        return [dict(r) for r in rows]

def get_run(run_id: str) -> dict[str, Any] | None:
    with _connect() as conn:
        row = conn.execute("SELECT * FROM runs WHERE run_id = ?", (run_id,)).fetchone()
        if not row:
            return None
        events = conn.execute("SELECT timestamp, stage, status, duration_ms, metadata_json FROM trace_events WHERE run_id = ? ORDER BY id ASC", (run_id,)).fetchall()
        return {
            "run_id": row["run_id"],
            "task_name": row["task_name"],
            "adapter_mode": row["adapter_mode"],
            "status": row["status"],
            "created_at": row["created_at"],
            "duration_ms": row["duration_ms"],
            "result": json.loads(row["result_json"]) if row["result_json"] else None,
            "metrics": json.loads(row["metrics_json"]) if row["metrics_json"] else {},
            "quarantine": json.loads(row["quarantine_json"]) if row["quarantine_json"] else None,
            "error": row["error_message"],
            "trace_events": [{**dict(e), "metadata": json.loads(e["metadata_json"])} for e in events],
        }

def delete_run(run_id: str) -> bool:
    with _connect() as conn:
        cur = conn.execute("DELETE FROM runs WHERE run_id = ?", (run_id,))
        return cur.rowcount > 0
