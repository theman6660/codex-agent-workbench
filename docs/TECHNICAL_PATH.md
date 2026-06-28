# 技术实现路径

本文记录这个桌面 Agent 实验台的总体技术路线、当前实现方式和后续改造入口。

## 1. 总体目标

目标是构建一个个人可控的桌面 Agent：

- 后端复用 Codex CLI / app-server 的开源基础。
- 前端使用开源桌面技术栈搭建自己的工作台。
- 中间通过稳定、清晰的协议桥接层连接。
- 后续可以替换模型 provider、改审批策略、改工具系统、改 UI。

这条路线避免直接复刻官方 Codex 桌面 App，本项目只使用公开开源的 Codex CLI / app-server 生态作为基础。

## 2. 上游资料阅读

已阅读并参考的上游文档：

- `codex-fork/README.md`
- `codex-fork/docs/install.md`
- `codex-fork/docs/config.md`
- `codex-fork/docs/exec.md`
- `codex-fork/codex-rs/app-server/README.md`
- `codex-fork/codex-rs/app-server-client/README.md`
- `codex-fork/codex-rs/app-server-daemon/README.md`

关键结论：

- Codex CLI 是本地运行的 coding agent。
- `codex app-server` 是给富客户端使用的接口层。
- app-server 支持 stdio JSONL、websocket、unix socket 等传输方式。
- 文档标注 websocket 当前 experimental / unsupported，因此本项目先使用 stdio。
- Windows 下 app-server daemon 是 Unix-only，不适合作为当前 Windows 原生方案。
- Windows 从源码构建建议走 WSL2；当前机器 PowerShell 环境没有 Rust/Cargo。

## 3. 当前技术栈

### 后端

当前使用 npm 分发的 Codex 二进制：

```text
@openai/codex
```

实际启动命令：

```text
codex app-server --stdio
```

为了避免 Windows `.cmd` shim 的 spawn 问题，Electron 主进程会优先定位 npm optional dependency 内的平台二进制：

```text
node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe
```

### 前端

```text
Electron
React
TypeScript
Vite
```

选择 Electron 而不是 Tauri 的原因：

- 当前机器没有 Rust/Cargo。
- Electron 在 Windows 原生环境下能直接跑。
- 主进程适合管理 app-server 子进程和 stdio。
- 后续可以逐步替换 UI，而不影响后端协议层。

## 4. 协议链路

核心链路：

```text
React renderer
  -> preload IPC facade
  -> Electron main IPC handlers
  -> CodexBridge
  -> codex app-server --stdio
```

主要文件：

```text
agent-desktop/src/main/codexBridge.ts
agent-desktop/src/main/index.ts
agent-desktop/src/preload/index.ts
agent-desktop/src/renderer/src/App.tsx
```

DeepSeek 模式额外增加一层本地 adapter：

```text
Codex app-server
  -> http://127.0.0.1:<port>/v1/responses
  -> DeepSeekProxy
  -> https://api.deepseek.com/chat/completions
```

原因：当前 Codex Rust 侧 `wire_api = "chat"` 已被移除，模型 provider 需要 Responses API 形态；DeepSeek 官方 OpenAI 格式接口是 Chat Completions 形态。因此不能只把 `openai_base_url` 改成 DeepSeek，需要本地做协议转换。

## 5. app-server 最小会话流程

当前实现的最小流程：

1. 启动 app-server：

   ```text
   codex app-server --stdio
   ```

2. 发送 `initialize`：

   ```json
   {
     "method": "initialize",
     "id": 1,
     "params": {
       "clientInfo": {
         "name": "han_codex_agent_desktop",
         "title": "Han Codex Agent Desktop",
         "version": "0.1.0"
       },
       "capabilities": {
         "experimentalApi": true
       }
     }
   }
   ```

3. 发送 `initialized` notification。

4. 如果用户在界面填写 API key，发送 `account/login/start`：

   ```json
   {
     "method": "account/login/start",
     "id": 2,
     "params": {
       "type": "apiKey",
       "apiKey": "<local input>"
     }
   }
   ```

5. 如果用户填写模型或 Base URL，发送 `config/batchWrite`：

   ```json
   {
     "method": "config/batchWrite",
     "id": 3,
     "params": {
       "edits": [
         {
           "keyPath": "model",
           "value": "gpt-5.2-codex",
           "mergeStrategy": "replace"
         },
         {
           "keyPath": "openai_base_url",
           "value": "https://api.openai.com/v1",
           "mergeStrategy": "replace"
         }
       ],
       "reloadUserConfig": true
     }
   }
   ```

6. 创建线程：

   ```json
   {
     "method": "thread/start",
     "id": 4,
     "params": {
       "cwd": "C:\\Users\\Administrator\\Desktop\\code",
       "model": "gpt-5.2-codex",
       "modelProvider": "openai",
       "approvalPolicy": "on-request",
       "sandbox": "workspace-write",
       "config": {
         "openai_base_url": "https://api.openai.com/v1"
       },
       "personality": "pragmatic"
     }
   }
   ```

7. 发送 turn：

   ```json
   {
     "method": "turn/start",
     "id": 5,
     "params": {
       "threadId": "<thread-id>",
       "input": [
         {
           "type": "text",
           "text": "Reply with exactly: OK"
         }
       ]
     }
   }
   ```

8. 监听流式事件：

   ```text
   item/agentMessage/delta
   item/commandExecution/outputDelta
   turn/completed
   error
   ```

## 5.1 DeepSeek adapter 流程

DeepSeek 模式不写 Codex 全局 `auth.json`，也不写用户 `config.toml`。启动线程前：

1. Electron 主进程启动 `DeepSeekProxy`。
2. `DeepSeekProxy` 监听 `127.0.0.1` 的随机端口。
3. `thread/start` 注入临时 provider：

   ```json
   {
     "modelProvider": "workbench-deepseek",
     "config": {
       "model_providers.workbench-deepseek": {
         "name": "DeepSeek via Workbench",
         "base_url": "http://127.0.0.1:<port>/v1",
         "wire_api": "responses",
         "request_max_retries": 0,
         "stream_max_retries": 0,
         "supports_websockets": false,
         "requires_openai_auth": false
       }
     }
   }
   ```

4. Codex 请求本地 `/v1/responses`。
5. Adapter 转成 DeepSeek `/chat/completions`：

   ```json
   {
     "model": "deepseek-v4-pro",
     "messages": [
       {
         "role": "system",
         "content": "<Codex instructions>"
       },
       {
         "role": "user",
         "content": "<user turn>"
       }
     ],
     "stream": true
   }
   ```

6. Adapter 把 DeepSeek SSE delta 转回 Codex Responses SSE：

   ```text
   response.created
   response.output_item.added
   response.output_text.delta
   response.output_item.done
   response.completed
   ```

当前实现文件：

```text
agent-desktop/src/main/deepSeekProxy.ts
```

## 6. 审批流

app-server 在需要命令执行或文件修改审批时，会向客户端发送 server-initiated JSON-RPC request。

当前处理方式：

- `CodexBridge` 捕获带 `id` 和 `method` 的 server request。
- 转发给 renderer。
- renderer 展示审批卡片。
- 用户选择：

```text
accept
decline
cancel
```

然后主进程回写：

```json
{
  "id": "<request-id>",
  "result": {
    "decision": "accept"
  }
}
```

## 7. 已验证内容

已完成验证：

```powershell
npm run codex:version
npm run typecheck
npm run build
npm run dev
```

验证结果：

- `codex-cli 0.142.3` 可运行。
- TypeScript 类型检查通过。
- Electron/Vite 构建通过。
- Electron 窗口短启动成功。
- app-server `initialize` 成功。
- `thread/start` 成功返回 thread id。
- `turn/start` 真实调用成功，模型返回 `OK`。

## 8. 后续深改入口

### 替换模型或 provider

优先看：

```text
codex-fork/codex-rs/model-provider
codex-fork/codex-rs/model-provider-info
codex-fork/codex-rs/responses-api-proxy
```

### 改 app-server 协议桥

```text
agent-desktop/src/main/codexBridge.ts
```

### 改桌面 UI

```text
agent-desktop/src/renderer/src/App.tsx
agent-desktop/src/renderer/src/styles.css
```

### 改权限和审批策略

先从前端配置入口入手：

```text
approvalPolicy
sandbox
permissions
approvalsReviewer
```

再进入 Codex Rust 侧：

```text
codex-fork/codex-rs/sandboxing
codex-fork/codex-rs/execpolicy
codex-fork/codex-rs/shell-escalation
```

## 9. 风险与边界

- OpenAI 托管模型侧的安全策略不在本地客户端内。
- 如果要完全控制模型行为，需要接入自有模型后端或本地模型。
- 当前项目是个人实验台，不是生产级安全沙箱。
- `approvalPolicy: "never"` 等高权限模式应谨慎使用。
