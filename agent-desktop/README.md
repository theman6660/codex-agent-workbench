# Han Codex Agent Desktop

Minimal Electron workbench for experimenting with a forked Codex agent stack.

For the full Chinese project overview, technical path, and usage guide, read:

- `../README.md`
- `../docs/TECHNICAL_PATH.md`
- `../docs/USAGE_GUIDE.md`

## What it does

- Starts `codex app-server --stdio` from Electron main.
- Performs the documented `initialize` / `initialized` handshake.
- Creates a local Codex thread with `thread/start`.
- Sends user input with `turn/start`.
- Streams agent text and command output into the renderer.
- Surfaces app-server approval requests so the user can accept, decline, or cancel.

## Important boundaries

- This project does not modify the OpenAI-hosted model safety layer.
- It is a local client shell around Codex app-server.
- For personal control over model behavior, replace the backend provider or fork the Codex core in `../codex-fork`.
- On this Windows machine, Rust/Cargo is not installed. The app currently uses the npm-distributed `@openai/codex` binary instead of building `../codex-fork` from source.

## Commands

```powershell
npm install
npm run codex:version
npm run dev
```

## Backend override

By default the main process runs:

```text
node_modules/@openai/codex-<platform>/vendor/<target>/bin/codex app-server --stdio
```

You can override this without editing code:

```powershell
$env:CODEX_AGENT_BACKEND_CMD="C:\path\to\your\codex.exe"
$env:CODEX_AGENT_BACKEND_ARGS="app-server --stdio"
npm run dev
```

## Protocol notes

The app-server protocol is JSON-RPC-like JSONL over stdio. The renderer never talks to the process directly; it uses Electron IPC exposed by `src/preload/index.ts`.

Useful files:

- `src/main/codexBridge.ts` - app-server lifecycle, JSONL parser, requests, notifications, approvals.
- `src/main/index.ts` - Electron window and IPC handlers.
- `src/renderer/src/App.tsx` - first-pass desktop workbench UI.
- `../codex-fork/codex-rs/app-server/README.md` - upstream app-server protocol documentation.
