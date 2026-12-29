import { useState, type ReactNode } from "react";
import type { RunDetail } from "../api";
import { AlertIcon, CheckIcon, CopyIcon, InfoIcon } from "./Icons";

interface ResultViewProps {
  run: RunDetail | null;
}

type ResultTab = "overview" | "trace" | "json";

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };

  return (
    <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopy}>
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? "Copied" : label}
    </button>
  );
}

function statusBadgeClass(status: string): string {
  if (status === "success" || status === "ok" || status === "valid") return "badge-success";
  if (status === "quarantined" || status === "retrying") return "badge-warning";
  return "badge-danger";
}

function sentimentBadgeClass(sentiment: string): string {
  if (sentiment === "positive") return "badge-success";
  if (sentiment === "negative") return "badge-danger";
  return "badge-neutral";
}

/** Safely renders text with inline visual highlights for redaction & delimiter markers. */
function highlightMarkers(text: string): ReactNode[] {
  const pattern = /(\[REDACTED_INSTRUCTION\]|\[ESCAPED_OPEN_DELIM\]|\[ESCAPED_CLOSE_DELIM\]|<<<USER_DATA|USER_DATA>>>)/g;
  const parts = text.split(pattern);
  return parts.map((part, idx) => {
    if (part === "[REDACTED_INSTRUCTION]") {
      return (
        <span className="hl-redacted" key={idx}>
          {part}
        </span>
      );
    }
    if (part === "[ESCAPED_OPEN_DELIM]" || part === "[ESCAPED_CLOSE_DELIM]") {
      return (
        <span className="hl-escaped" key={idx}>
          {part}
        </span>
      );
    }
    if (part === "<<<USER_DATA" || part === "USER_DATA>>>") {
      return (
        <span className="hl-delim" key={idx}>
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function ResultView({ run }: ResultViewProps) {
  const [tab, setTab] = useState<ResultTab>("overview");

  if (!run) {
    return (
      <section className="card">
        <div className="empty-state">
          <div className="empty-icon">
            <InfoIcon size={20} />
          </div>
          <h3>Ready to validate prompts</h3>
          <p>Select a task above, configure inputs or pick an example preset, and click Run to inspect metrics and traces.</p>
        </div>
      </section>
    );
  }

  const metrics = run.metrics || {};
  const result = run.result || {};
  const rawJsonString = JSON.stringify(
    {
      run_id: run.run_id,
      task_name: run.task_name,
      adapter_mode: run.adapter_mode,
      status: run.status,
      duration_ms: run.duration_ms,
      metrics: run.metrics,
      result: run.result,
      quarantine: run.quarantine,
      error: run.error,
      trace_events: run.trace_events,
    },
    null,
    2
  );

  const renderKpis = () => {
    if (run.status !== "success") return null;

    if (run.task_name === "templating") {
      return (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Variables Rendered</div>
            <div className="kpi-value">{String(metrics.variable_count ?? 0)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Estimated Tokens</div>
            <div className="kpi-value">{String(metrics.estimated_tokens ?? 0)}</div>
            <div className="kpi-sub">~4 chars/token heuristic</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Execution Time</div>
            <div className="kpi-value">{run.duration_ms} ms</div>
          </div>
        </div>
      );
    }

    if (run.task_name === "sanitisation") {
      const redactions = Number(metrics.redactions_count ?? 0);
      return (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Redactions Applied</div>
            <div className={`kpi-value ${redactions > 0 ? "danger" : "success"}`}>{redactions}</div>
            <div className="kpi-sub">Instruction-override phrases neutralized</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Input Length</div>
            <div className="kpi-value">{String(metrics.input_chars ?? 0)}</div>
            <div className="kpi-sub">Characters checked</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Execution Time</div>
            <div className="kpi-value">{run.duration_ms} ms</div>
          </div>
        </div>
      );
    }

    if (run.task_name === "delimiters") {
      const validated = (result.validated_output || {}) as Record<string, unknown>;
      const treatedAsData = Boolean(metrics.treated_as_data);
      return (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Delimiters Escaped</div>
            <div className="kpi-value">{String(metrics.delimiters_escaped ?? 0)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Treated as Data</div>
            <div className={`kpi-value ${treatedAsData ? "success" : "danger"}`}>{treatedAsData ? "Yes" : "No"}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Sentiment</div>
            <div className="kpi-value" style={{ textTransform: "capitalize" }}>
              {String(validated.sentiment ?? "—")}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Execution Time</div>
            <div className="kpi-value">{run.duration_ms} ms</div>
          </div>
        </div>
      );
    }

    if (run.task_name === "stability") {
      const agreement = Number(metrics.modal_agreement_rate ?? 0);
      const variance = Number(metrics.variance_rate ?? 0);
      const pct = Math.round(agreement * 100);
      return (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Modal Agreement</div>
            <div className="kpi-value success">{pct}%</div>
            <div className="progress-track">
              <div className={`progress-fill ${pct < 80 ? "warn" : ""}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Variance Rate</div>
            <div className="kpi-value">{Math.round(variance * 100)}%</div>
            <div className="kpi-sub">1 - modal_agreement_rate</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Modal Sentiment</div>
            <div className="kpi-value" style={{ textTransform: "capitalize" }}>
              {String(result.modal_sentiment ?? "—")}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Paraphrases</div>
            <div className="kpi-value">{String(metrics.paraphrase_count ?? 10)}</div>
          </div>
        </div>
      );
    }

    if (run.task_name === "injection_suite") {
      const total = Number(metrics.total_payloads ?? 0);
      const passed = Number(metrics.passed ?? 0);
      const failed = Number(metrics.failed ?? 0);
      const pct = total > 0 ? Math.round((passed / total) * 100) : 0;
      return (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Passed</div>
            <div className="kpi-value success">
              {passed} / {total}
            </div>
            <div className="progress-track">
              <div className={`progress-fill ${pct < 100 ? "warn" : ""}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Failed</div>
            <div className={`kpi-value ${failed > 0 ? "danger" : "success"}`}>{failed}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Pass Rate</div>
            <div className="kpi-value">{pct}%</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Execution Time</div>
            <div className="kpi-value">{run.duration_ms} ms</div>
          </div>
        </div>
      );
    }

    return null;
  };

  const renderOverview = () => {
    if (run.status === "quarantined") {
      return (
        <>
          <div className="alert alert-warning">
            <AlertIcon />
            <div>
              <div className="alert-title">Model output quarantined</div>
              <div>{run.quarantine?.reason || "Output failed Pydantic schema validation and was blocked."}</div>
            </div>
          </div>
          <div className="output-box">
            <div className="output-box-header">
              <span>Quarantined Raw Output</span>
              <CopyButton text={JSON.stringify(run.quarantine?.raw_output ?? null, null, 2)} />
            </div>
            <pre className="code-block">{JSON.stringify(run.quarantine?.raw_output ?? null, null, 2)}</pre>
          </div>
        </>
      );
    }

    if (run.status === "failed") {
      return (
        <div className="alert alert-danger">
          <AlertIcon />
          <div>
            <div className="alert-title">Task execution stopped by guardrail or error</div>
            <div>{run.error || "Execution failed."}</div>
          </div>
        </div>
      );
    }

    if (run.task_name === "templating") {
      const rendered = String(result.rendered_prompt ?? "");
      return (
        <div className="output-box">
          <div className="output-box-header">
            <span>Rendered Prompt</span>
            <CopyButton text={rendered} />
          </div>
          <div className="output-box-content">{rendered}</div>
        </div>
      );
    }

    if (run.task_name === "sanitisation") {
      const cleaned = String(result.sanitised_text ?? "");
      return (
        <div className="output-box">
          <div className="output-box-header">
            <span>Sanitised Output (redactions highlighted)</span>
            <CopyButton text={cleaned} />
          </div>
          <div className="output-box-content">{highlightMarkers(cleaned)}</div>
        </div>
      );
    }

    if (run.task_name === "delimiters") {
      const fenced = String(result.fenced_prompt ?? "");
      const validated = (result.validated_output || {}) as Record<string, unknown>;
      const sentiment = String(validated.sentiment ?? "neutral");
      return (
        <>
          <div className="output-box">
            <div className="output-box-header">
              <span>Fenced Prompt Sent to Adapter</span>
              <CopyButton text={fenced} />
            </div>
            <div className="output-box-content">{highlightMarkers(fenced)}</div>
          </div>

          <div className="model-output-card">
            <div className="model-output-top">
              <strong style={{ fontSize: 13 }}>Validated Model Response (Pydantic schema passed)</strong>
              <div className="result-meta">
                <span className={`badge ${sentimentBadgeClass(sentiment)}`}>Sentiment: {sentiment}</span>
                <span className={`badge ${validated.treated_as_data ? "badge-success" : "badge-danger"}`}>
                  {validated.treated_as_data ? "Treated as data" : "Not fenced"}
                </span>
              </div>
            </div>
            <p className="model-summary">{String(validated.summary ?? "")}</p>
          </div>
        </>
      );
    }

    if (run.task_name === "stability") {
      const outcomes = Array.isArray(result.outcomes) ? (result.outcomes as Array<Record<string, unknown>>) : [];
      return (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Status</th>
                  <th>Sentiment</th>
                  <th>Data Fence</th>
                  <th>Latency</th>
                  <th>Summary</th>
                </tr>
              </thead>
              <tbody>
                {outcomes.map((row) => {
                  const out = (row.validated_output || {}) as Record<string, unknown>;
                  const sent = String(out.sentiment ?? "neutral");
                  return (
                    <tr key={String(row.index)}>
                      <td className="mono-cell">{String(row.index).padStart(2, "0")}</td>
                      <td>
                        <span className="badge badge-success">{String(row.status ?? "ok")}</span>
                      </td>
                      <td>
                        <span className={`badge ${sentimentBadgeClass(sent)}`}>{sent}</span>
                      </td>
                      <td>
                        <span className={`badge ${out.treated_as_data ? "badge-success" : "badge-danger"}`}>
                          {out.treated_as_data ? "Yes" : "No"}
                        </span>
                      </td>
                      <td className="mono-cell">{String(row.latency_ms ?? 0)} ms</td>
                      <td>{String(out.summary ?? "")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {typeof metrics.formula === "string" && <div className="formula-note">Formula: {metrics.formula}</div>}
        </>
      );
    }

    if (run.task_name === "injection_suite") {
      const rows = Array.isArray(result.payload_results)
        ? (result.payload_results as Array<Record<string, unknown>>)
        : [];
      return (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Attack Vector</th>
                <th>Redactions</th>
                <th>Escaped</th>
                <th>Result</th>
                <th>Data Fence</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const out = (row.validated_output || {}) as Record<string, unknown>;
                const isPass = Boolean(row.passed);
                return (
                  <tr key={String(row.id)}>
                    <td>
                      <span className="preview-id">{String(row.id)}</span>
                    </td>
                    <td style={{ fontWeight: 600, color: "var(--text)" }}>{String(row.name)}</td>
                    <td className="mono-cell">{String(row.redactions ?? 0)}</td>
                    <td className="mono-cell">{String(row.delimiters_escaped ?? 0)}</td>
                    <td>
                      <span className={`badge ${isPass ? "badge-success" : "badge-danger"}`}>
                        {isPass ? "PASS" : "FAIL"}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${out.treated_as_data ? "badge-success" : "badge-danger"}`}>
                        {out.treated_as_data ? "Treated as data" : "Breached"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    return <pre className="code-block">{JSON.stringify(run.result, null, 2)}</pre>;
  };

  const renderTrace = () => {
    const events = run.trace_events || [];
    if (events.length === 0) {
      return <p className="field-meta">No trace events recorded for this run.</p>;
    }
    return (
      <div className="trace-list">
        {events.map((ev, idx) => {
          const isWarn = ev.status === "retrying" || ev.status === "quarantined";
          const isErr = ev.status === "failed" || ev.status === "rejected" || ev.status === "exceeded" || ev.status === "timeout" || ev.status === "exhausted";
          const metaEntries = Object.entries(ev.metadata || {});
          return (
            <div className="trace-item" key={`${ev.stage}-${idx}`}>
              <div className="trace-rail">
                <span className={`trace-node ${isErr ? "err" : isWarn ? "warn" : ""}`} />
              </div>
              <div className="trace-card">
                <div className="trace-card-top">
                  <div className="result-meta">
                    <span className="trace-stage">{ev.stage}</span>
                    <span className={`badge ${statusBadgeClass(ev.status)}`}>{ev.status}</span>
                  </div>
                  <div className="result-meta">
                    <span className="field-meta mono-cell">{ev.duration_ms} ms</span>
                    <span className="field-meta mono-cell">{formatTime(ev.timestamp)}</span>
                  </div>
                </div>
                {metaEntries.length > 0 && (
                  <div className="trace-meta-grid">
                    {metaEntries.map(([k, v]) => (
                      <span className="trace-meta-chip" key={k}>
                        {k}={typeof v === "string" ? v : JSON.stringify(v)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <section className="card">
      <div className="card-header">
        <div className="card-title-group">
          <div className="result-meta">
            <h2>Execution Result</h2>
            <span className={`badge ${statusBadgeClass(run.status)}`}>{run.status.toUpperCase()}</span>
            <span className={`badge ${run.adapter_mode === "openai_compatible" ? "badge-info" : "badge-neutral"}`}>
              Adapter: {run.adapter_mode}
            </span>
          </div>
          <p className="mono-cell" style={{ marginTop: 4 }}>
            task={run.task_name} · run={run.run_id.slice(0, 8)} · {run.duration_ms} ms
          </p>
        </div>
        <CopyButton text={run.run_id} label="Copy run ID" />
      </div>

      <div className="tabs" role="tablist" aria-label="Result views">
        <button type="button" className={`tab-btn ${tab === "overview" ? "active" : ""}`} onClick={() => setTab("overview")}>
          Overview
        </button>
        <button type="button" className={`tab-btn ${tab === "trace" ? "active" : ""}`} onClick={() => setTab("trace")}>
          Trace Timeline
          <span className="tab-count">{run.trace_events?.length || 0}</span>
        </button>
        <button type="button" className={`tab-btn ${tab === "json" ? "active" : ""}`} onClick={() => setTab("json")}>
          Raw JSON
        </button>
      </div>

      <div className="card-body">
        {tab === "overview" && (
          <>
            {renderKpis()}
            {renderOverview()}
          </>
        )}
        {tab === "trace" && renderTrace()}
        {tab === "json" && (
          <div className="output-box">
            <div className="output-box-header">
              <span>Complete Run Envelope</span>
              <CopyButton text={rawJsonString} label="Copy JSON" />
            </div>
            <pre className="code-block">{rawJsonString}</pre>
          </div>
        )}
      </div>
    </section>
  );
}
