export type AgentStatus = "stopped" | "starting" | "ready" | "running" | "error";

export interface AgentStartOptions {
  cwd: string;
  provider?: "openai" | "deepseek";
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  approvalPolicy?: "never" | "on-request" | "on-failure" | "untrusted";
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
}

export interface AgentTurnOptions {
  text: string;
}

export interface AgentEvent {
  kind: string;
  message?: string;
  payload?: unknown;
}

export interface PendingApproval {
  requestId: string | number;
  method: string;
  params: unknown;
}
