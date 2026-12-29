from typing import Any
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from ..core.config import settings
from ..core.tasks import SUPPORTED_TASKS, run_task
from ..db.database import delete_run, get_run, list_runs, save_run

router = APIRouter(prefix="/api/v1")

class TaskRequest(BaseModel):
    payload: dict[str, Any] = Field(default_factory=dict)

@router.get("/health")
def health():
    return {"status": "ok", "adapter_mode": settings.provider_mode}

@router.post("/tasks/{task_name}")
def execute_task(task_name: str, body: TaskRequest):
    if task_name not in SUPPORTED_TASKS:
        raise HTTPException(status_code=400, detail="Unsupported task name.")
    output = run_task(task_name, body.payload)
    save_run(output)
    return output

@router.get("/runs")
def get_runs():
    return {"runs": list_runs()}

@router.get("/runs/{run_id}")
def get_run_detail(run_id: str):
    record = get_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Run not found.")
    return record

@router.delete("/runs/{run_id}")
def remove_run(run_id: str):
    if not delete_run(run_id):
        raise HTTPException(status_code=404, detail="Run not found.")
    return {"deleted": True, "run_id": run_id}
