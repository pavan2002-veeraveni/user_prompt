export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "http://localhost:8000/api/v1").replace(/\/+$/, "");

export const API_DOCS_URL = API_BASE_URL.startsWith("http")
  ? API_BASE_URL.replace(/\/api\/v1$/, "") + "/docs"
  : "/docs";

export type TaskName =
  | "templating"
  | "sanitisation"
  | "delimiters"
  | "stability"
  | "injection_suite";

export interface HealthResponse {
  status: string;
  adapter_mode: string;
}

export interface TraceEvent {
  run_id?: string;
  timestamp: string;
  stage: string;
  status: string;
  duration_ms: number;
  metadata: Record<string, unknown>;
}

export interface RunSummary {
  run_id: string;
  task_name: TaskName | string;
  adapter_mode: string;
  status: "success" | "quarantined" | "failed" | string;
  created_at?: string;
  duration_ms: number;
}

export interface RunDetail extends RunSummary {
  result: Record<string, unknown> | null;
  metrics: Record<string, unknown>;
  quarantine: { reason: string; raw_output: unknown } | null;
  error?: string | null;
  trace_path?: string | null;
  trace_events: TraceEvent[];
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = `${detail}: ${body.detail}`;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export async function checkHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE_URL}/health`);
  return handleResponse<HealthResponse>(res);
}

export async function runTask(taskName: TaskName, payload: Record<string, unknown>): Promise<RunDetail> {
  const res = await fetch(`${API_BASE_URL}/tasks/${taskName}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload }),
  });
  return handleResponse<RunDetail>(res);
}

export async function listRuns(): Promise<{ runs: RunSummary[] }> {
  const res = await fetch(`${API_BASE_URL}/runs`);
  return handleResponse<{ runs: RunSummary[] }>(res);
}

export async function getRun(runId: string): Promise<RunDetail> {
  const res = await fetch(`${API_BASE_URL}/runs/${runId}`);
  return handleResponse<RunDetail>(res);
}

export async function deleteRun(runId: string): Promise<{ deleted: boolean; run_id: string }> {
  const res = await fetch(`${API_BASE_URL}/runs/${runId}`, { method: "DELETE" });
  return handleResponse<{ deleted: boolean; run_id: string }>(res);
}
