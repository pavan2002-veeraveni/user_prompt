import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  API_DOCS_URL,
  checkHealth,
  deleteRun,
  getRun,
  listRuns,
  runTask,
  type HealthResponse,
  type RunDetail,
  type RunSummary,
} from "./api";
import {
  ExternalLinkIcon,
  InfoIcon,
  RefreshIcon,
  ShieldCheckIcon,
  TaskIcon,
  TrashIcon,
} from "./components/Icons";
import { ResultView } from "./components/ResultView";
import { TaskForm } from "./components/TaskForm";
import { TASKS, type TaskMeta } from "./tasksMeta";

function formatShortTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function statusBadgeClass(status: string): string {
  if (status === "success") return "badge-success";
  if (status === "quarantined") return "badge-warning";
  return "badge-danger";
}

export default function App() {
  const [selectedTask, setSelectedTask] = useState<TaskMeta>(TASKS[0]);
  const [mode, setMode] = useState<"form" | "json">("form");
  const [payloadObj, setPayloadObj] = useState<Record<string, unknown>>(TASKS[0].defaultPayload);
  const [payloadText, setPayloadText] = useState(JSON.stringify(TASKS[0].defaultPayload, null, 2));

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<RunDetail | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthOnline, setHealthOnline] = useState<boolean | null>(null);

  const [history, setHistory] = useState<RunSummary[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "success" | "quarantined" | "failed">("all");
  const [searchQuery, setSearchQuery] = useState("");

  const refreshHealth = useCallback(async () => {
    try {
      const data = await checkHealth();
      setHealth(data);
      setHealthOnline(true);
    } catch {
      setHealth(null);
      setHealthOnline(false);
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const data = await listRuns();
      setHistory(data.runs || []);
      setHistoryError(null);
    } catch (err: unknown) {
      setHistoryError(err instanceof Error ? err.message : "Could not reach backend API.");
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    void refreshHistory();
  }, [refreshHealth, refreshHistory]);

  const applyPayload = (next: Record<string, unknown>) => {
    setPayloadObj(next);
    setPayloadText(JSON.stringify(next, null, 2));
    setError(null);
  };

  const handleSelectTask = (task: TaskMeta) => {
    setSelectedTask(task);
    applyPayload(task.defaultPayload);
  };

  const handleModeChange = (nextMode: "form" | "json") => {
    setError(null);
    if (nextMode === "form" && mode === "json") {
      try {
        const parsed = JSON.parse(payloadText);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setError("JSON payload must be an object before switching back to Guided Form.");
          return;
        }
        setPayloadObj(parsed as Record<string, unknown>);
      } catch {
        setError("Fix invalid JSON before switching back to Guided Form.");
        return;
      }
    }
    if (nextMode === "json" && mode === "form") {
      setPayloadText(JSON.stringify(payloadObj, null, 2));
    }
    setMode(nextMode);
  };

  const handleRun = async () => {
    setError(null);
    let requestPayload: Record<string, unknown> = payloadObj;

    if (mode === "json") {
      try {
        const parsed = JSON.parse(payloadText);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setError("Payload must be a JSON object.");
          return;
        }
        requestPayload = parsed as Record<string, unknown>;
        setPayloadObj(requestPayload);
      } catch {
        setError("Invalid JSON syntax. Please check commas, quotes, and braces.");
        return;
      }
    }

    setLoading(true);
    try {
      const result = await runTask(selectedTask.id, requestPayload);
      setActiveRun(result);
      await Promise.all([refreshHistory(), refreshHealth()]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Execution failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleInspect = async (runId: string) => {
    setError(null);
    try {
      const detail = await getRun(runId);
      setActiveRun(detail);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load run details.");
    }
  };

  const handleDelete = async (runId: string) => {
    setError(null);
    try {
      await deleteRun(runId);
      if (activeRun?.run_id === runId) setActiveRun(null);
      await refreshHistory();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to delete run.");
    }
  };

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return history.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.task_name.toLowerCase().includes(q) ||
        item.run_id.toLowerCase().includes(q) ||
        item.adapter_mode.toLowerCase().includes(q)
      );
    });
  }, [history, statusFilter, searchQuery]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark">
              <ShieldCheckIcon size={20} />
            </div>
            <div>
              <h1 className="brand-title">PromptGuard</h1>
              <p className="brand-subtitle">Topic 6 · Create &amp; Validate User Prompts</p>
            </div>
          </div>

          <div className="topbar-status">
            <span
              className={`status-chip ${healthOnline === true ? "online" : healthOnline === false ? "offline" : ""}`}
              title="Live status from GET /api/v1/health"
            >
              <span className="status-dot" />
              {healthOnline === true ? "API Online" : healthOnline === false ? "API Offline" : "Checking…"}
            </span>

            {health && (
              <span
                className={`status-chip ${health.adapter_mode === "openai_compatible" ? "adapter-live" : ""}`}
                title="Active backend provider adapter"
              >
                Adapter: {health.adapter_mode}
              </span>
            )}

            <button
              type="button"
              className="icon-link-btn"
              onClick={() => {
                void refreshHealth();
                void refreshHistory();
              }}
              title="Refresh API status and run history"
            >
              <RefreshIcon /> Refresh
            </button>

            <a className="icon-link-btn" href={API_DOCS_URL} target="_blank" rel="noreferrer">
              API Docs <ExternalLinkIcon />
            </a>
          </div>
        </div>
      </header>

      <main className="page-container">
        <div className="pipeline-banner">
          <div className="pipeline-note">
            <InfoIcon />
            <span>
              <strong>Defense in depth:</strong> Regex sanitisation and delimiter fencing reduce prompt-injection risk
              but do not guarantee immunity on live LLMs.
            </span>
          </div>
          <div className="pipeline-steps" aria-label="Validation pipeline stages">
            <span className="pipeline-step">1. Template</span>
            <span className="pipeline-arrow">→</span>
            <span className="pipeline-step">2. Sanitise &amp; Fence</span>
            <span className="pipeline-arrow">→</span>
            <span className="pipeline-step">3. Budget &amp; Retry</span>
            <span className="pipeline-arrow">→</span>
            <span className="pipeline-step">4. Validate / Quarantine</span>
          </div>
        </div>

        <nav className="task-grid" aria-label="Assessment tasks">
          {TASKS.map((task) => {
            const active = selectedTask.id === task.id;
            return (
              <button
                key={task.id}
                type="button"
                className={`task-card ${active ? "active" : ""}`}
                onClick={() => handleSelectTask(task)}
              >
                <div className="task-card-top">
                  <div className="task-icon">
                    <TaskIcon task={task.id} size={15} />
                  </div>
                  <span className="task-index">TASK {task.index}</span>
                </div>
                <div className="task-card-title">{task.title}</div>
                <div className="task-card-desc">{task.shortDesc}</div>
              </button>
            );
          })}
        </nav>

        <div className="workspace-grid">
          <div className="main-column">
            <TaskForm
              key={selectedTask.id}
              task={selectedTask}
              payload={payloadObj}
              payloadText={payloadText}
              mode={mode}
              loading={loading}
              error={error}
              onModeChange={handleModeChange}
              onPayloadChange={applyPayload}
              onPayloadTextChange={setPayloadText}
              onPreset={applyPayload}
              onReset={() => applyPayload(selectedTask.defaultPayload)}
              onRun={() => void handleRun()}
            />

            <ResultView key={activeRun?.run_id ?? "empty"} run={activeRun} />
          </div>

          <aside className="card history-panel" aria-label="Run history">
            <div className="card-header">
              <div className="card-title-group">
                <h2>Run History</h2>
                <p>
                  {filteredHistory.length} of {history.length} saved in SQLite
                </p>
              </div>
              <button
                type="button"
                className="icon-btn neutral"
                onClick={() => void refreshHistory()}
                title="Refresh run history"
              >
                <RefreshIcon />
              </button>
            </div>

            <div className="history-filters">
              <input
                className="input"
                type="search"
                placeholder="Search task, run ID, adapter…"
                value={searchQuery}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              />
              <select
                className="select"
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                  setStatusFilter(e.target.value as "all" | "success" | "quarantined" | "failed")
                }
              >
                <option value="all">All statuses</option>
                <option value="success">Success only</option>
                <option value="quarantined">Quarantined only</option>
                <option value="failed">Failed only</option>
              </select>
            </div>

            <div className="history-list">
              {historyError && (
                <div className="alert alert-danger" style={{ margin: 4 }}>
                  <div>
                    <div className="alert-title">Backend unreachable</div>
                    <div style={{ fontSize: 12 }}>{historyError}</div>
                  </div>
                </div>
              )}

              {!historyError && filteredHistory.length === 0 && (
                <div className="empty-state" style={{ padding: "28px 12px" }}>
                  <p>No matching runs yet.</p>
                </div>
              )}

              {filteredHistory.map((item) => {
                const isSelected = activeRun?.run_id === item.run_id;
                return (
                  <div
                    key={item.run_id}
                    className={`history-item ${isSelected ? "selected" : ""}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => void handleInspect(item.run_id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void handleInspect(item.run_id);
                      }
                    }}
                  >
                    <div className="history-item-main">
                      <div className="history-item-top">
                        <span className="history-task">{item.task_name}</span>
                        <span className={`badge ${statusBadgeClass(item.status)}`}>{item.status}</span>
                      </div>
                      <div className="history-item-sub">
                        <span>{item.adapter_mode}</span>
                        <span>·</span>
                        <span>{item.duration_ms} ms</span>
                        {item.created_at && (
                          <>
                            <span>·</span>
                            <span>{formatShortTime(item.created_at)}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Delete run"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(item.run_id);
                      }}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
