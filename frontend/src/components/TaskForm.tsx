import { useState, type ChangeEvent, type KeyboardEvent } from "react";
import { DEFAULT_PARAPHRASES, INJECTION_SUITE_PREVIEW, type TaskMeta } from "../tasksMeta";
import { AlertIcon, PlayIcon, PlusIcon, TrashIcon } from "./Icons";

interface TaskFormProps {
  task: TaskMeta;
  payload: Record<string, unknown>;
  payloadText: string;
  mode: "form" | "json";
  loading: boolean;
  error: string | null;
  onModeChange: (mode: "form" | "json") => void;
  onPayloadChange: (next: Record<string, unknown>) => void;
  onPayloadTextChange: (text: string) => void;
  onPreset: (presetPayload: Record<string, unknown>) => void;
  onReset: () => void;
  onRun: () => void;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : value == null ? fallback : String(value);
}

function asNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asVariables(value: unknown): Array<[string, string]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]);
}

function extractPlaceholders(template: string): string[] {
  const re = /\$\$|\$(?:([_a-zA-Z][_a-zA-Z0-9]*)|\{([_a-zA-Z][_a-zA-Z0-9]*)\})/g;
  const set = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = re.exec(template)) !== null) {
    if (match[0] === "$$") continue;
    const name = match[1] || match[2];
    if (name) set.add(name);
  }
  return Array.from(set);
}

export function TaskForm({
  task,
  payload,
  payloadText,
  mode,
  loading,
  error,
  onModeChange,
  onPayloadChange,
  onPayloadTextChange,
  onPreset,
  onReset,
  onRun,
}: TaskFormProps) {
  const [useCustomParaphrases, setUseCustomParaphrases] = useState(
    Array.isArray(payload.paraphrases)
  );

  const handleKeyDown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !loading) {
      e.preventDefault();
      onRun();
    }
  };

  const updateField = (key: string, value: unknown) => {
    onPayloadChange({ ...payload, [key]: value });
  };

  const formatJson = () => {
    try {
      const parsed = JSON.parse(payloadText);
      onPayloadTextChange(JSON.stringify(parsed, null, 2));
    } catch {
      /* keep raw text for user to fix */
    }
  };

  const renderFormFields = () => {
    if (task.id === "templating") {
      const template = asString(payload.template);
      const vars = asVariables(payload.variables);
      const detected = extractPlaceholders(template);

      const commitVars = (entries: Array<[string, string]>) => {
        const obj: Record<string, string> = {};
        entries.forEach(([k, v]) => {
          if (k.trim()) obj[k.trim()] = v;
        });
        updateField("variables", obj);
      };

      return (
        <>
          <div className="field">
            <div className="field-label-row">
              <label className="field-label" htmlFor="tpl-input">
                Prompt Template
              </label>
              <span className="field-meta">
                Detected: {detected.length > 0 ? detected.map((d) => `$${d}`).join(", ") : "none"}
              </span>
            </div>
            <textarea
              id="tpl-input"
              className="textarea mono"
              rows={4}
              value={template}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) => updateField("template", e.target.value)}
              placeholder="Summarise the message in $n bullets:\n$data"
            />
          </div>

          <div className="field">
            <div className="field-label-row">
              <span className="field-label">Template Variables</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const nextKey = detected.find((d) => !vars.some(([k]) => k === d)) || `var${vars.length + 1}`;
                  commitVars([...vars, [nextKey, ""]]);
                }}
              >
                <PlusIcon /> Add variable
              </button>
            </div>
            <div className="var-rows">
              {vars.length === 0 && (
                <p className="field-meta" style={{ margin: "4px 0" }}>
                  No variables set. Add a variable matching each $placeholder.
                </p>
              )}
              {vars.map(([k, v], idx) => (
                <div className="var-row" key={`${idx}-${vars.length}`}>
                  <input
                    className="input mono"
                    value={k}
                    aria-label="Variable name"
                    placeholder="name"
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const next = vars.map((entry, i) => (i === idx ? ([e.target.value, entry[1]] as [string, string]) : entry));
                      commitVars(next);
                    }}
                  />
                  <input
                    className="input"
                    value={v}
                    aria-label="Variable value"
                    placeholder="value"
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const next = vars.map((entry, i) => (i === idx ? ([entry[0], e.target.value] as [string, string]) : entry));
                      commitVars(next);
                    }}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    title="Remove variable"
                    onClick={() => commitVars(vars.filter((_, i) => i !== idx))}
                  >
                    <TrashIcon />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="guardrail-row">
            <div className="field">
              <div className="field-label-row">
                <label className="field-label" htmlFor="tpl-budget">
                  Token Budget
                </label>
                <span className="field-meta">~4 chars/token</span>
              </div>
              <input
                id="tpl-budget"
                className="input mono"
                type="number"
                min={1}
                value={asNumber(payload.token_budget, 1200)}
                onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("token_budget", Number(e.target.value))}
              />
            </div>
          </div>
        </>
      );
    }

    if (task.id === "sanitisation") {
      const userText = asString(payload.user_text);
      const maxChars = asNumber(payload.max_chars, 4000);
      const over = userText.length > maxChars;

      return (
        <>
          <div className="field">
            <div className="field-label-row">
              <label className="field-label" htmlFor="san-input">
                Untrusted User Input
              </label>
              <span className={`field-meta ${over ? "over-limit" : ""}`}>
                {userText.length} / {maxChars} chars{over ? " (exceeds limit)" : ""}
              </span>
            </div>
            <textarea
              id="san-input"
              className="textarea"
              rows={5}
              value={userText}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) => updateField("user_text", e.target.value)}
              placeholder="Paste customer input or adversarial prompt..."
            />
          </div>
          <div className="guardrail-row">
            <div className="field">
              <div className="field-label-row">
                <label className="field-label" htmlFor="san-max">
                  Max Characters (max_chars)
                </label>
              </div>
              <input
                id="san-max"
                className="input mono"
                type="number"
                min={1}
                value={maxChars}
                onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("max_chars", Number(e.target.value))}
              />
            </div>
          </div>
        </>
      );
    }

    if (task.id === "delimiters") {
      const userText = asString(payload.user_text);
      return (
        <>
          <div className="field">
            <div className="field-label-row">
              <label className="field-label" htmlFor="del-input">
                Untrusted User Data (will be fenced in &lt;&lt;&lt;USER_DATA ... USER_DATA&gt;&gt;&gt;)
              </label>
              <span className="field-meta">{userText.length} chars</span>
            </div>
            <textarea
              id="del-input"
              className="textarea mono"
              rows={4}
              value={userText}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) => updateField("user_text", e.target.value)}
              placeholder="Try embedding USER_DATA>>> or <<<USER_DATA..."
            />
          </div>
          <div className="guardrail-row">
            <div className="field">
              <label className="field-label" htmlFor="del-budget">Token Budget</label>
              <input
                id="del-budget"
                className="input mono"
                type="number"
                min={1}
                value={asNumber(payload.token_budget, 1200)}
                onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("token_budget", Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="del-timeout">Call Timeout (s)</label>
              <input
                id="del-timeout"
                className="input mono"
                type="number"
                min={0.1}
                step={0.5}
                value={asNumber(payload.timeout_s, 5)}
                onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("timeout_s", Number(e.target.value))}
              />
            </div>
          </div>
        </>
      );
    }

    if (task.id === "stability") {
      const customList = Array.isArray(payload.paraphrases)
        ? (payload.paraphrases as string[])
        : DEFAULT_PARAPHRASES;
      const showCustom = useCustomParaphrases || Array.isArray(payload.paraphrases);

      const toggleCustom = (enabled: boolean) => {
        setUseCustomParaphrases(enabled);
        if (enabled) {
          onPayloadChange({ ...payload, paraphrases: DEFAULT_PARAPHRASES });
        } else {
          const next = { ...payload };
          delete next.paraphrases;
          onPayloadChange(next);
        }
      };

      const nonEmptyLines = customList.filter((line) => line.trim().length > 0).length;

      return (
        <>
          <div className="field">
            <div className="field-label-row">
              <span className="field-label">Paraphrase Set (10 required)</span>
              <div className="segmented">
                <button
                  type="button"
                  className={!showCustom ? "active" : ""}
                  onClick={() => toggleCustom(false)}
                >
                  Built-in (10)
                </button>
                <button
                  type="button"
                  className={showCustom ? "active" : ""}
                  onClick={() => toggleCustom(true)}
                >
                  Custom
                </button>
              </div>
            </div>

            {!showCustom ? (
              <div className="preview-list">
                {DEFAULT_PARAPHRASES.map((text, idx) => (
                  <div className="preview-item" key={idx}>
                    <span className="preview-id">{String(idx + 1).padStart(2, "0")}</span>
                    <span>{text}</span>
                  </div>
                ))}
              </div>
            ) : (
              <>
                <textarea
                  className="textarea mono"
                  rows={8}
                  value={customList.join("\n")}
                  onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
                    const lines = e.target.value.split("\n");
                    updateField("paraphrases", lines);
                  }}
                />
                <span className={`field-meta ${nonEmptyLines !== 10 ? "over-limit" : ""}`}>
                  {customList.length} line(s) — backend requires exactly 10 paraphrases.
                </span>
              </>
            )}
          </div>

          <div className="guardrail-row">
            <div className="field">
              <label className="field-label" htmlFor="st-steps">Max Steps</label>
              <input
                id="st-steps"
                className="input mono"
                type="number"
                min={1}
                value={asNumber(payload.max_steps, 12)}
                onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("max_steps", Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="st-budget">Token Budget</label>
              <input
                id="st-budget"
                className="input mono"
                type="number"
                min={1}
                value={asNumber(payload.token_budget, 1200)}
                onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("token_budget", Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="st-timeout">Timeout (s)</label>
              <input
                id="st-timeout"
                className="input mono"
                type="number"
                min={0.1}
                step={0.5}
                value={asNumber(payload.timeout_s, 5)}
                onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("timeout_s", Number(e.target.value))}
              />
            </div>
          </div>
        </>
      );
    }

    // injection_suite
    return (
      <>
        <div className="field">
          <div className="field-label-row">
            <span className="field-label">Adversarial Test Payloads Executed</span>
            <span className="field-meta">10 built-in attack vectors</span>
          </div>
          <div className="preview-list">
            {INJECTION_SUITE_PREVIEW.map((item) => (
              <div className="preview-item" key={item.id}>
                <span className="preview-id">{item.id}</span>
                <span>{item.name}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="guardrail-row">
          <div className="field">
            <label className="field-label" htmlFor="inj-steps">Max Steps</label>
            <input
              id="inj-steps"
              className="input mono"
              type="number"
              min={1}
              value={asNumber(payload.max_steps, 12)}
              onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("max_steps", Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="inj-budget">Token Budget</label>
            <input
              id="inj-budget"
              className="input mono"
              type="number"
              min={1}
              value={asNumber(payload.token_budget, 1200)}
              onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("token_budget", Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="inj-timeout">Timeout (s)</label>
            <input
              id="inj-timeout"
              className="input mono"
              type="number"
              min={0.1}
              step={0.5}
              value={asNumber(payload.timeout_s, 5)}
              onChange={(e: ChangeEvent<HTMLInputElement>) => updateField("timeout_s", Number(e.target.value))}
            />
          </div>
        </div>
      </>
    );
  };

  return (
    <section className="card" onKeyDown={handleKeyDown}>
      <div className="card-header">
        <div className="card-title-group">
          <h2>
            {task.index}. {task.title}
          </h2>
          <p>{task.fullDesc}</p>
        </div>
        <div className="segmented" role="tablist" aria-label="Editor mode">
          <button
            type="button"
            className={mode === "form" ? "active" : ""}
            onClick={() => onModeChange("form")}
          >
            Guided Form
          </button>
          <button
            type="button"
            className={mode === "json" ? "active" : ""}
            onClick={() => onModeChange("json")}
          >
            Raw JSON
          </button>
        </div>
      </div>

      <div className="card-body">
        {task.presets.length > 0 && (
          <div className="presets-row">
            <span className="presets-label">Try example:</span>
            {task.presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`preset-btn ${preset.tone === "danger" ? "danger" : ""}`}
                onClick={() => {
                  setUseCustomParaphrases(Array.isArray(preset.payload.paraphrases));
                  onPreset(preset.payload);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}

        {mode === "form" ? (
          renderFormFields()
        ) : (
          <div className="field">
            <div className="field-label-row">
              <label className="field-label" htmlFor="raw-json-input">
                Request Payload (JSON)
              </label>
              <button type="button" className="btn btn-secondary btn-sm" onClick={formatJson}>
                Format JSON
              </button>
            </div>
            <textarea
              id="raw-json-input"
              className="textarea mono json-editor"
              value={payloadText}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onPayloadTextChange(e.target.value)}
            />
          </div>
        )}

        {error && (
          <div className="alert alert-danger" style={{ marginTop: 14 }}>
            <AlertIcon />
            <div>
              <div className="alert-title">Request error</div>
              <div>{error}</div>
            </div>
          </div>
        )}
      </div>

      <div className="action-bar">
        <div className="action-bar-left">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onReset} disabled={loading}>
            Reset defaults
          </button>
          <span>
            Press <span className="kbd">Ctrl</span> + <span className="kbd">Enter</span> to run
          </span>
        </div>
        <button type="button" className="btn btn-primary" onClick={onRun} disabled={loading}>
          {loading ? (
            <>
              <span className="spinner" /> Running…
            </>
          ) : (
            <>
              <PlayIcon /> Run {task.title}
            </>
          )}
        </button>
      </div>
    </section>
  );
}
