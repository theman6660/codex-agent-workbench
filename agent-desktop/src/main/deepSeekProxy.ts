import { createServer, IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

type JsonObject = Record<string, unknown>;

interface DeepSeekProxyOptions {
  apiKey?: string;
  baseUrl?: string;
}

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface DeepSeekChatChunk {
  choices?: Array<{
    delta?: {
      content?: string;
      reasoning_content?: string;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const PROVIDER_NOTE =
  "DeepSeek compatibility mode is text-only in this workbench. Do not call tools; answer directly in text.";

export class DeepSeekProxy {
  private server: Server | null = null;
  private localBaseUrl: string | null = null;
  private readonly apiKey?: string;
  private readonly upstreamBaseUrl: string;

  constructor(options: DeepSeekProxyOptions) {
    this.apiKey = options.apiKey?.trim() || undefined;
    this.upstreamBaseUrl = normalizeBaseUrl(options.baseUrl || DEFAULT_DEEPSEEK_BASE_URL);
  }

  async start(): Promise<string> {
    if (this.localBaseUrl) {
      return this.localBaseUrl;
    }

    this.server = createServer((request, response) => {
      this.handleRequest(request, response).catch((error) => {
        sendJson(response, 500, {
          error: {
            message: error instanceof Error ? error.message : String(error)
          }
        });
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(0, "127.0.0.1", resolve);
    });

    const address = this.server.address() as AddressInfo;
    this.localBaseUrl = `http://127.0.0.1:${address.port}/v1`;
    return this.localBaseUrl;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    this.localBaseUrl = null;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method || "GET";
    const path = request.url?.split("?")[0] || "/";

    if (method === "GET" && path === "/v1/models") {
      sendJson(response, 200, {
        object: "list",
        data: [
          { id: "deepseek-v4-pro", object: "model", owned_by: "deepseek" },
          { id: "deepseek-v4-flash", object: "model", owned_by: "deepseek" },
          { id: "deepseek-chat", object: "model", owned_by: "deepseek" },
          { id: "deepseek-reasoner", object: "model", owned_by: "deepseek" }
        ]
      });
      return;
    }

    if (method !== "POST" || path !== "/v1/responses") {
      sendJson(response, 404, { error: { message: `Unsupported DeepSeek proxy route: ${method} ${path}` } });
      return;
    }

    const requestBody = (await readJson(request)) as JsonObject;
    const authorization = this.authorizationHeader(request);
    if (!authorization) {
      sendJson(response, 401, { error: { message: "DeepSeek API key is required" } });
      return;
    }

    const upstreamResponse = await fetch(`${this.upstreamBaseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(toDeepSeekChatRequest(requestBody))
    });

    if (!upstreamResponse.ok) {
      const text = await upstreamResponse.text();
      sendJson(response, upstreamResponse.status, {
        error: {
          message: text || `DeepSeek request failed with HTTP ${upstreamResponse.status}`
        }
      });
      return;
    }

    if (!upstreamResponse.body) {
      sendJson(response, 502, { error: { message: "DeepSeek did not return a response body" } });
      return;
    }

    await streamDeepSeekAsResponses(upstreamResponse, response);
  }

  private authorizationHeader(request: IncomingMessage): string | undefined {
    if (this.apiKey) {
      return `Bearer ${this.apiKey}`;
    }
    const header = request.headers.authorization;
    return Array.isArray(header) ? header[0] : header;
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "") || DEFAULT_DEEPSEEK_BASE_URL;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function toDeepSeekChatRequest(request: JsonObject): JsonObject {
  const messages = toChatMessages(request);
  return {
    model: stringValue(request.model) || "deepseek-v4-pro",
    messages,
    stream: true
  };
}

function toChatMessages(request: JsonObject): ChatMessage[] {
  const messages: ChatMessage[] = [];
  const instructions = stringValue(request.instructions);
  if (instructions) {
    messages.push({ role: "system", content: `${instructions}\n\n${PROVIDER_NOTE}` });
  } else {
    messages.push({ role: "system", content: PROVIDER_NOTE });
  }

  const input = Array.isArray(request.input) ? request.input : [];
  for (const item of input) {
    const message = responseItemToChatMessage(item);
    if (message && message.content.trim()) {
      messages.push(message);
    }
  }

  return messages.length > 0 ? messages : [{ role: "user", content: "" }];
}

function responseItemToChatMessage(item: unknown): ChatMessage | null {
  if (!isObject(item)) return null;
  const type = stringValue(item.type);

  if (type === "message") {
    const role = normalizeRole(stringValue(item.role));
    return {
      role,
      content: contentItemsToText(item.content)
    };
  }

  if (type === "function_call_output" || type === "custom_tool_call_output") {
    return {
      role: "user",
      content: `Tool result:\n${contentItemsToText(item.output)}`
    };
  }

  if (type === "function_call" || type === "custom_tool_call" || type === "local_shell_call") {
    return {
      role: "assistant",
      content: `[Previous tool call omitted in DeepSeek text mode: ${type}]`
    };
  }

  return null;
}

function normalizeRole(role?: string): ChatMessage["role"] {
  if (role === "assistant") return "assistant";
  if (role === "system" || role === "developer") return "system";
  return "user";
}

function contentItemsToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) {
    return isObject(content) ? JSON.stringify(content) : "";
  }

  return content
    .map((item) => {
      if (typeof item === "string") return item;
      if (!isObject(item)) return "";
      const text = stringValue(item.text);
      if (text) return text;
      if (item.type === "input_image") return "[image omitted]";
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

async function streamDeepSeekAsResponses(upstreamResponse: Response, response: ServerResponse): Promise<void> {
  const body = upstreamResponse.body;
  if (!body) {
    sendJson(response, 502, { error: { message: "DeepSeek did not return a response body" } });
    return;
  }

  response.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });

  const responseId = `resp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const messageId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  let finalText = "";
  let usage: DeepSeekChatChunk["usage"] | undefined;

  sendSseEvent(response, {
    type: "response.created",
    response: { id: responseId }
  });
  sendSseEvent(response, {
    type: "response.output_item.added",
    item: {
      type: "message",
      role: "assistant",
      id: messageId,
      content: [{ type: "output_text", text: "" }]
    }
  });

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() || "";

    for (const event of events) {
      const data = event
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");

      if (!data || data === "[DONE]") continue;
      const chunk = JSON.parse(data) as DeepSeekChatChunk;
      if (chunk.usage) usage = chunk.usage;
      const delta = chunk.choices
        ?.map((choice) => [choice.delta?.reasoning_content, choice.delta?.content].filter(Boolean).join(""))
        .join("");

      if (delta) {
        finalText += delta;
        sendSseEvent(response, { type: "response.output_text.delta", delta });
      }
    }
  }

  sendSseEvent(response, {
    type: "response.output_item.done",
    item: {
      type: "message",
      role: "assistant",
      id: messageId,
      content: [{ type: "output_text", text: finalText }]
    }
  });
  sendSseEvent(response, {
    type: "response.completed",
    response: {
      id: responseId,
      usage: toResponsesUsage(usage)
    }
  });
  response.end();
}

function toResponsesUsage(usage: DeepSeekChatChunk["usage"]): JsonObject {
  const inputTokens = usage?.prompt_tokens || 0;
  const outputTokens = usage?.completion_tokens || 0;
  return {
    input_tokens: inputTokens,
    input_tokens_details: null,
    output_tokens: outputTokens,
    output_tokens_details: null,
    total_tokens: usage?.total_tokens || inputTokens + outputTokens
  };
}

function sendSseEvent(response: ServerResponse, event: JsonObject): void {
  response.write(`event: ${String(event.type)}\n`);
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

function sendJson(response: ServerResponse, statusCode: number, value: JsonObject): void {
  if (response.headersSent) return;
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
