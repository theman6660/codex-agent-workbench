# Architecture

## Upstream docs read

- `codex-fork/README.md`
- `codex-fork/docs/install.md`
- `codex-fork/docs/config.md`
- `codex-fork/docs/exec.md`
- `codex-fork/codex-rs/app-server/README.md`
- `codex-fork/codex-rs/app-server-client/README.md`
- `codex-fork/codex-rs/app-server-daemon/README.md`

## Design

The app is deliberately thin:

```text
React renderer
  -> preload IPC facade
  -> Electron main IPC handlers
  -> CodexBridge
  -> codex app-server --stdio
```

The renderer never talks directly to the app-server process. `CodexBridge` owns:

- app-server process startup
- JSONL parsing
- request id tracking
- `initialize` and `initialized`
- `thread/start`
- `turn/start`
- stream notifications such as `item/agentMessage/delta`
- approval requests and responses

## Protocol choices

- Transport: stdio JSONL, because upstream marks websocket as experimental/unsupported.
- Thread creation: `thread/start` with `approvalPolicy: "on-request"` and `sandbox: "workspace-write"`.
- Approvals: server-initiated JSON-RPC requests are forwarded to the renderer.
- Backend binary: direct platform binary from `@openai/codex-<platform>`, not the Windows `.cmd` shim.

## Intentional limits

- No attempt to clone the proprietary Codex desktop UI.
- No attempt to bypass OpenAI-hosted model-side safety behavior.
- No Rust source build yet, because this PowerShell environment has no Rust/Cargo and upstream docs recommend WSL2 on Windows.
- No packaged installer yet; use dev mode while iterating on protocol and UX.

## Next modification points

- Replace provider/model behavior in `codex-fork/codex-rs/model-provider`.
- Change app-server protocol handling in `agent-desktop/src/main/codexBridge.ts`.
- Build richer UI in `agent-desktop/src/renderer/src/App.tsx`.
- Add thread list/history using app-server `thread/list`, `thread/read`, and `thread/resume`.
- Add command/diff-specific views from app-server `item/*` notifications.
