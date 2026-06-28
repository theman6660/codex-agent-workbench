import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { DeepSeekProxy } from "./deepSeekProxy";
import type { AgentEvent, AgentStartOptions, AgentStatus, AgentTurnOptions, PendingApproval } from "./types";

type JsonObject = Record<string, unknown>;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

interface ThreadStartResult {
  thread?: {
    id?: string;
  };
}

interface ConfigEdit {
  keyPath: string;
  value: string;
  mergeStrategy: "replace";
}

interface AppliedStartupSettings {
  modelProvider?: string;
  requestConfig?: JsonObject;
}

const CLIENT_INFO = {
  name: "han_codex_agent_desktop",
  title: "Han Codex Agent Desktop",
  version: "0.1.0"
};

export class CodexBridge extends EventEmitter {
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private lineBuffer = "";
  private status: AgentStatus = "stopped";
  private threadId: string | null = null;
  private pending = new Map<string | number, PendingRequest>();
  private readonly projectRoot: string;
  private deepSeekProxy: DeepSeekProxy | null = null;

  constructor(projectRoot: string) {
    super();
    this.projectRoot = projectRoot;
  }

  getStatus(): AgentStatus {
    return this.status;
  }

  async start(options: AgentStartOptions): Promise<{ status: AgentStatus; threadId: string | null }> {
    if (this.child) {
      return { status: this.status, threadId: this.threadId };
    }

    this.setStatus("starting", "Starting codex app-server");

    const { command, args } = this.resolveBackendLaunch();

    this.child = spawn(command, args, {
      cwd: this.projectRoot,
      env: {
        ...process.env,
        LOG_FORMAT: "json"
      },
      shell: false
    });

    this.child.stdout.on("data", (chunk: Buffer) => this.handleStdout(chunk.toString("utf8")));
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.emitAgentEvent({ kind: "stderr", message: chunk.toString("utf8") });
    });
    this.child.on("exit", (code, signal) => {
      const message = `codex app-server exited: code=${code ?? "null"} signal=${signal ?? "null"}`;
      this.child = null;
      this.threadId = null;
      void this.stopDeepSeekProxy();
      this.rejectAll(new Error(message));
      this.setStatus(code === 0 ? "stopped" : "error", message);
    });
    this.child.on("error", (error) => {
      this.child = null;
      this.threadId = null;
      void this.stopDeepSeekProxy();
      this.rejectAll(error);
      this.setStatus("error", error.message);
    });

    await this.sendRequest("initialize", {
      clientInfo: CLIENT_INFO,
      capabilities: { experimentalApi: true }
    });
    this.sendNotification("initialized", {});

    const settings = await this.applyStartupSettings(options);

    const result = (await this.sendRequest("thread/start", {
      cwd: resolve(options.cwd),
      model: options.model?.trim() || undefined,
      modelProvider: settings.modelProvider,
      approvalPolicy: options.approvalPolicy || "on-request",
      sandbox: options.sandbox || "workspace-write",
      config: settings.requestConfig,
      personality: "pragmatic",
      serviceName: CLIENT_INFO.name
    })) as ThreadStartResult;

    this.threadId = result.thread?.id || null;
    if (!this.threadId) {
      throw new Error("app-server did not return a thread id");
    }

    this.setStatus("ready", `Thread ready: ${this.threadId}`);
    return { status: this.status, threadId: this.threadId };
  }

  async sendTurn(options: AgentTurnOptions): Promise<void> {
    if (!this.child || !this.threadId) {
      throw new Error("Agent is not started");
    }
    this.setStatus("running", "Turn started");
    await this.sendRequest("turn/start", {
      threadId: this.threadId,
      clientUserMessageId: crypto.randomUUID(),
      input: [{ type: "text", text: options.text }]
    });
  }

  async resolveApproval(requestId: string | number, decision: "accept" | "decline" | "cancel"): Promise<void> {
    if (!this.child) {
      throw new Error("Agent is not started");
    }
    this.writeJson({ id: requestId, result: { decision } });
  }

  stop(): void {
    if (!this.child) {
      this.setStatus("stopped", "Already stopped");
      return;
    }
    const child = this.child;
    this.child = null;
    this.threadId = null;
    child.kill();
    void this.stopDeepSeekProxy();
    this.rejectAll(new Error("app-server stopped"));
    this.setStatus("stopped", "Stopped");
  }

  private resolveBackendLaunch(): { command: string; args: string[] } {
    if (process.env.CODEX_AGENT_BACKEND_CMD) {
      return {
        command: process.env.CODEX_AGENT_BACKEND_CMD,
        args: process.env.CODEX_AGENT_BACKEND_ARGS
          ? process.env.CODEX_AGENT_BACKEND_ARGS.split(" ").filter(Boolean)
          : ["app-server", "--stdio"]
      };
    }

    const targetTripleByPlatform: Partial<Record<NodeJS.Platform, string>> = {
      win32: "x86_64-pc-windows-msvc",
      linux: "x86_64-unknown-linux-musl",
      darwin: process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin"
    };
    const packageNameByPlatform: Partial<Record<NodeJS.Platform, string>> = {
      win32: "codex-win32-x64",
      linux: "codex-linux-x64",
      darwin: process.arch === "arm64" ? "codex-darwin-arm64" : "codex-darwin-x64"
    };

    const packageName = packageNameByPlatform[process.platform];
    const targetTriple = targetTripleByPlatform[process.platform];
    if (packageName && targetTriple) {
      const executableName = process.platform === "win32" ? "codex.exe" : "codex";
      const platformBinary = join(
        this.projectRoot,
        "node_modules",
        "@openai",
        packageName,
        "vendor",
        targetTriple,
        "bin",
        executableName
      );
      if (existsSync(platformBinary)) {
        return { command: platformBinary, args: ["app-server", "--stdio"] };
      }
    }

    const binName = process.platform === "win32" ? "codex.cmd" : "codex";
    const localBin = join(this.projectRoot, "node_modules", ".bin", binName);
    return { command: localBin, args: ["app-server", "--stdio"] };
  }

  private async applyStartupSettings(options: AgentStartOptions): Promise<AppliedStartupSettings> {
    const apiKey = options.apiKey?.trim() || undefined;
    const model = options.model?.trim() || undefined;
    const baseUrl = options.baseUrl?.trim().replace(/\/+$/, "") || undefined;
    const provider = options.provider || "openai";

    if (provider === "deepseek") {
      this.setStatus("starting", "Starting local DeepSeek adapter");
      await this.stopDeepSeekProxy();
      this.deepSeekProxy = new DeepSeekProxy({ apiKey, baseUrl });
      const proxyBaseUrl = await this.deepSeekProxy.start();
      const providerId = "workbench-deepseek";
      return {
        modelProvider: providerId,
        requestConfig: {
          [`model_providers.${providerId}`]: {
            name: "DeepSeek via Workbench",
            base_url: proxyBaseUrl,
            wire_api: "responses",
            request_max_retries: 0,
            stream_max_retries: 0,
            supports_websockets: false,
            requires_openai_auth: false
          }
        }
      };
    }

    if (apiKey) {
      this.setStatus("starting", "Saving API key with codex app-server");
      await this.sendRequest("account/login/start", {
        type: "apiKey",
        apiKey
      });
    }

    const edits: ConfigEdit[] = [];
    if (model) {
      edits.push({ keyPath: "model", value: model, mergeStrategy: "replace" });
    }
    if (baseUrl) {
      edits.push({ keyPath: "openai_base_url", value: baseUrl, mergeStrategy: "replace" });
    }

    if (edits.length > 0) {
      this.setStatus("starting", "Writing Codex config");
      await this.sendRequest("config/batchWrite", {
        edits,
        reloadUserConfig: true
      });
    }

    return {
      modelProvider: apiKey || baseUrl ? "openai" : undefined,
      requestConfig: baseUrl ? { openai_base_url: baseUrl } : undefined
    };
  }

  private async stopDeepSeekProxy(): Promise<void> {
    if (!this.deepSeekProxy) return;
    const proxy = this.deepSeekProxy;
    this.deepSeekProxy = null;
    await proxy.stop();
  }

  private sendRequest(method: string, params?: JsonObject): Promise<unknown> {
    const id = this.nextId++;
    const request = { id, method, params: params || {} };
    const promise = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.writeJson(request);
    return promise;
  }

  private sendNotification(method: string, params?: JsonObject): void {
    this.writeJson({ method, params: params || {} });
  }

  private writeJson(message: JsonObject): void {
    if (!this.child) {
      throw new Error("app-server process is not available");
    }
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private handleStdout(text: string): void {
    this.lineBuffer += text;
    let index = this.lineBuffer.indexOf("\n");
    while (index >= 0) {
      const rawLine = this.lineBuffer.slice(0, index).trim();
      this.lineBuffer = this.lineBuffer.slice(index + 1);
      if (rawLine) {
        this.handleMessage(rawLine);
      }
      index = this.lineBuffer.indexOf("\n");
    }
  }

  private handleMessage(rawLine: string): void {
    let message: JsonObject;
    try {
      message = JSON.parse(rawLine) as JsonObject;
    } catch {
      this.emitAgentEvent({ kind: "raw", message: rawLine });
      return;
    }

    if ("id" in message && ("result" in message || "error" in message)) {
      this.handleResponse(message);
      return;
    }

    if ("id" in message && typeof message.method === "string") {
      this.handleServerRequest(message);
      return;
    }

    if (typeof message.method === "string") {
      this.handleNotification(message);
      return;
    }

    this.emitAgentEvent({ kind: "message", payload: message });
  }

  private handleResponse(message: JsonObject): void {
    const id = message.id as string | number;
    const pending = this.pending.get(id);
    if (!pending) {
      this.emitAgentEvent({ kind: "orphan-response", payload: message });
      return;
    }
    this.pending.delete(id);
    if ("error" in message) {
      pending.reject(new Error(JSON.stringify(message.error)));
    } else {
      pending.resolve(message.result);
    }
  }

  private handleServerRequest(message: JsonObject): void {
    const request: PendingApproval = {
      requestId: message.id as string | number,
      method: String(message.method),
      params: message.params
    };
    this.emitAgentEvent({ kind: "approval-request", payload: request });
  }

  private handleNotification(message: JsonObject): void {
    const method = String(message.method);

    if (method === "item/agentMessage/delta") {
      const params = message.params as JsonObject | undefined;
      this.emitAgentEvent({ kind: "agent-delta", message: String(params?.delta ?? ""), payload: params });
      return;
    }

    if (method === "item/commandExecution/outputDelta") {
      const params = message.params as JsonObject | undefined;
      this.emitAgentEvent({ kind: "command-output", message: String(params?.delta ?? ""), payload: params });
      return;
    }

    if (method === "turn/completed") {
      this.setStatus("ready", "Turn completed");
      this.emitAgentEvent({ kind: "turn-completed", payload: message.params });
      return;
    }

    if (method === "error") {
      const params = message.params as JsonObject | undefined;
      this.setStatus("error", JSON.stringify(params?.error ?? params ?? message));
      this.emitAgentEvent({ kind: "error", payload: params });
      return;
    }

    this.emitAgentEvent({ kind: method, payload: message.params });
  }

  private setStatus(status: AgentStatus, message?: string): void {
    this.status = status;
    this.emitAgentEvent({ kind: "status", message, payload: { status, threadId: this.threadId } });
  }

  private emitAgentEvent(event: AgentEvent): void {
    this.emit("event", event);
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }
    this.pending.clear();
  }
}
