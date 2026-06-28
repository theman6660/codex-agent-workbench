import { FormEvent, useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

type LogLevel = "agent" | "system" | "tool" | "approval" | "error";
type Provider = "openai" | "deepseek";

interface LogEntry {
  id: string;
  level: LogLevel;
  text: string;
}

interface Approval {
  requestId: string | number;
  method: string;
  params: unknown;
}

const defaultWorkspace = "C:\\Users\\Administrator\\Desktop\\code";

function App(): ReactElement {
  const [workspace, setWorkspace] = useState(defaultWorkspace);
  const [provider, setProvider] = useState<Provider>("openai");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [status, setStatus] = useState("stopped");
  const [input, setInput] = useState("");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);

  const canSend = useMemo(() => status === "ready" || status === "running", [status]);

  useEffect(() => {
    return window.agentDesktop.onAgentEvent((event) => {
      if (event.kind === "status") {
        const payload = event.payload as { status?: string } | undefined;
        setStatus(payload?.status || "unknown");
      }

      if (event.kind === "agent-delta" && event.message) {
        appendLog("agent", event.message, true);
        return;
      }

      if (event.kind === "command-output" && event.message) {
        appendLog("tool", event.message, true);
        return;
      }

      if (event.kind === "approval-request") {
        const approval = event.payload as Approval;
        setApprovals((current) => [...current, approval]);
        appendLog("approval", `Approval requested: ${approval.method}\n${JSON.stringify(approval.params, null, 2)}`);
        return;
      }

      if (event.kind === "stderr" && event.message) {
        appendLog("system", event.message);
        return;
      }

      if (event.kind === "error") {
        appendLog("error", JSON.stringify(event.payload, null, 2));
        return;
      }

      if (event.message) {
        appendLog("system", event.message);
      }
    });
  }, []);

  function appendLog(level: LogLevel, text: string, append = false): void {
    setLogs((current) => {
      if (append && current.length > 0 && current[current.length - 1].level === level) {
        const next = [...current];
        next[next.length - 1] = { ...next[next.length - 1], text: next[next.length - 1].text + text };
        return next;
      }
      return [...current, { id: crypto.randomUUID(), level, text }];
    });
  }

  async function startAgent(): Promise<void> {
    appendLog("system", `Starting agent in ${workspace}`);
    try {
      await window.agentDesktop.startAgent({
        cwd: workspace,
        provider,
        apiKey: apiKey.trim() || undefined,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim() || undefined,
        approvalPolicy: "on-request",
        sandbox: "workspace-write"
      });
      setApiKey("");
    } catch (error) {
      appendLog("error", error instanceof Error ? error.message : String(error));
    }
  }

  function changeProvider(nextProvider: Provider): void {
    setProvider(nextProvider);
    if (nextProvider === "deepseek") {
      setBaseUrl((current) => current.trim() || "https://api.deepseek.com");
      setModel((current) => current.trim() || "deepseek-v4-pro");
    }
  }

  async function stopAgent(): Promise<void> {
    await window.agentDesktop.stopAgent();
  }

  async function submitTurn(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput("");
    appendLog("system", `You: ${text}`);
    try {
      await window.agentDesktop.sendTurn({ text });
    } catch (error) {
      appendLog("error", error instanceof Error ? error.message : String(error));
    }
  }

  async function answerApproval(approval: Approval, decision: "accept" | "decline" | "cancel"): Promise<void> {
    setApprovals((current) => current.filter((item) => item.requestId !== approval.requestId));
    appendLog("approval", `Approval ${decision}: ${approval.method}`);
    await window.agentDesktop.resolveApproval(approval.requestId, decision);
  }

  return (
    <main className="shell">
      <aside className="sidebar">
        <div>
          <p className="eyebrow">Local Workbench</p>
          <h1>Han Codex Agent</h1>
        </div>

        <label>
          Workspace
          <input value={workspace} onChange={(event) => setWorkspace(event.target.value)} />
        </label>

        <label>
          Provider
          <select value={provider} onChange={(event) => changeProvider(event.target.value as Provider)}>
            <option value="openai">OpenAI-compatible</option>
            <option value="deepseek">DeepSeek</option>
          </select>
        </label>

        <label>
          API key
          <input
            type="password"
            placeholder="Paste once, then Start"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            autoComplete="off"
          />
        </label>

        <label>
          Base URL
          <input
            placeholder={provider === "deepseek" ? "https://api.deepseek.com" : "https://api.openai.com/v1"}
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        </label>

        <label>
          Model
          <input
            placeholder={provider === "deepseek" ? "deepseek-v4-pro" : "gpt-5.2-codex"}
            value={model}
            onChange={(event) => setModel(event.target.value)}
          />
        </label>

        <div className={`status status-${status}`}>{status}</div>

        <div className="actions">
          <button type="button" onClick={startAgent} disabled={status === "starting" || status === "ready" || status === "running"}>
            Start
          </button>
          <button type="button" onClick={stopAgent} disabled={status === "stopped"}>
            Stop
          </button>
        </div>

        <div className="notes">
          <span>Auth</span>
          <code>{provider === "deepseek" ? "local DeepSeek adapter" : "local app-server login"}</code>
          <span>Backend</span>
          <code>codex app-server --stdio</code>
          <span>Transport</span>
          <code>Electron IPC + JSONL</code>
        </div>
      </aside>

      <section className="workspace">
        <div className="logPane">
          {logs.length === 0 ? (
            <div className="empty">Start the backend, then send a small request.</div>
          ) : (
            logs.map((entry) => (
              <article key={entry.id} className={`log log-${entry.level}`}>
                <pre>{entry.text}</pre>
              </article>
            ))
          )}
        </div>

        {approvals.length > 0 && (
          <div className="approvalDock">
            {approvals.map((approval) => (
              <div className="approvalCard" key={String(approval.requestId)}>
                <strong>{approval.method}</strong>
                <pre>{JSON.stringify(approval.params, null, 2)}</pre>
                <div>
                  <button type="button" onClick={() => answerApproval(approval, "accept")}>
                    Accept
                  </button>
                  <button type="button" onClick={() => answerApproval(approval, "decline")}>
                    Decline
                  </button>
                  <button type="button" onClick={() => answerApproval(approval, "cancel")}>
                    Cancel
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form className="composer" onSubmit={submitTurn}>
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Ask the agent to inspect or edit the selected workspace..."
          />
          <button type="submit" disabled={!canSend || !input.trim()}>
            Send
          </button>
        </form>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
