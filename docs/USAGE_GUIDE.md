# 使用与二次开发指南

本文说明如何运行当前桌面 Agent、如何替换后端、以及后续如何继续开发。

## 1. 环境要求

当前已验证环境：

- Windows
- Node.js `v24.15.0`
- npm `11.12.1`
- Git
- GitHub CLI

当前 PowerShell 环境未安装：

- Rust
- Cargo

因此当前版本不从 Rust 源码构建 Codex，而是使用 npm 分发的 `@openai/codex` 二进制。

## 2. 安装依赖

```powershell
cd C:\Users\Administrator\Desktop\code\codex-agent-workbench\agent-desktop
npm install
```

如果 Electron 下载较慢，可以使用本机代理和镜像：

```powershell
$env:HTTP_PROXY="http://127.0.0.1:7892"
$env:HTTPS_PROXY="http://127.0.0.1:7892"
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
npm install --fetch-timeout=600000 --fetch-retries=3
```

## 3. 启动桌面 Agent

```powershell
cd C:\Users\Administrator\Desktop\code\codex-agent-workbench\agent-desktop
npm run dev
```

启动后界面包含：

- Workspace：当前 Agent 工作目录。
- Provider：选择 OpenAI-compatible 或 DeepSeek。
- API key：第一次使用时粘贴密钥，启动成功后界面会自动清空。
- Base URL：可选 OpenAI-compatible 入口覆盖。
- Model：可选模型名。
- Start：启动 app-server 并创建线程。
- Stop：停止 app-server。
- 输入框：发送任务。
- 日志区：显示 agent 输出、命令输出、错误、审批请求。

## 4. 基本使用流程

1. 启动应用：

   ```powershell
   npm run dev
   ```

2. 在 Workspace 中填写目标目录，例如：

   ```text
   C:\Users\Administrator\Desktop\code
   ```

3. 第一次使用时，在 API key 里粘贴你的密钥。

4. 按需填写 Base URL 和模型：

   ```text
   Base URL: https://api.openai.com/v1
   Model: gpt-5.2-codex
   ```

   如果你已经通过本应用或 CLI 登录过，API key 可以留空。Base URL 会写入 Codex 用户配置里的 `openai_base_url`。

5. 点击 `Start`。

6. 等状态变成 `ready`。

7. 输入任务，例如：

   ```text
   Explain this workspace briefly.
   ```

8. 如果出现审批卡片，根据内容选择：

   - Accept：允许。
   - Decline：拒绝。
   - Cancel：取消。

## 4.1 API 与模型设置说明

当前界面设置走的是 app-server 的公开协议：

- API key：调用 `account/login/start`，类型为 `apiKey`。密钥保存在本机 Codex 登录状态中，不写入本仓库。
- Model：写入 Codex 用户配置的 `model`，同时作为当前线程的模型覆盖。
- Base URL：写入 Codex 用户配置的 `openai_base_url`，同时作为当前线程的配置覆盖。

注意：

- 不要把 API key 写进 README、脚本或提交历史。
- Base URL 适用于 Codex 当前内置 OpenAI provider 的地址覆盖。
- 很多“OpenAI-compatible”服务只兼容 Chat Completions，不一定兼容 Codex 当前使用的 Responses API；这种情况需要继续改 `model-provider`，不是只填 URL 能解决。

## 4.2 DeepSeek 使用流程

DeepSeek 官方 OpenAI 格式入口是：

```text
https://api.deepseek.com
```

官方文档入口：[DeepSeek API Docs](https://api-docs.deepseek.com/)。

在本应用里使用 DeepSeek：

1. Provider 选择 `DeepSeek`。
2. API key 粘贴你的 DeepSeek key。
3. Base URL 保持默认 `https://api.deepseek.com`。
4. Model 使用 `deepseek-v4-pro` 或 `deepseek-v4-flash`。
5. 点击 `Start`，等状态变成 `ready`。
6. 在输入框发送任务。

实现方式：

- 本应用会启动一个本地 adapter，只监听 `127.0.0.1`。
- Codex app-server 仍然请求本地的 `/v1/responses`。
- adapter 会把请求转成 DeepSeek `/chat/completions`，再把 DeepSeek SSE 流转回 Codex 能读的 Responses SSE。
- API key 只保存在本次 adapter 内存里，不写入 Codex 全局登录状态。

当前限制：

- DeepSeek 模式优先支持普通文本回复、代码解释、方案建议。
- 暂不支持让 DeepSeek 直接触发 Codex 工具调用、命令执行和文件编辑。
- 如果需要真正的 DeepSeek coding agent，需要继续实现 Chat Completions tool calls 到 Codex Responses tool items 的双向转换。

## 5. 常用开发命令

```powershell
cd C:\Users\Administrator\Desktop\code\codex-agent-workbench\agent-desktop

npm run codex:version
npm run typecheck
npm run build
npm run dev
```

说明：

- `npm run codex:version` 检查 Codex CLI 二进制是否可用。
- `npm run typecheck` 做 TypeScript 类型检查。
- `npm run build` 做完整构建。
- `npm run dev` 启动开发模式桌面应用。

## 6. 替换后端二进制

默认后端来自：

```text
node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe
```

后续如果你从 `codex-fork` 编译出自己的 Codex，可以通过环境变量替换：

```powershell
$env:CODEX_AGENT_BACKEND_CMD="C:\path\to\your\codex.exe"
$env:CODEX_AGENT_BACKEND_ARGS="app-server --stdio"
npm run dev
```

这样不需要改 Electron 前端代码。

## 7. 修改 UI

主要文件：

```text
agent-desktop/src/renderer/src/App.tsx
agent-desktop/src/renderer/src/styles.css
```

建议优先补这些功能：

- 线程列表。
- 历史记录。
- 当前 turn 状态。
- 命令执行卡片。
- 文件 diff 展示。
- 更细粒度的 approval 面板。
- 模型/provider 设置面板。

## 8. 修改协议桥

主要文件：

```text
agent-desktop/src/main/codexBridge.ts
```

这里负责：

- 启动 app-server。
- 维护 request id。
- 解析 JSONL。
- 处理 response。
- 处理 notification。
- 转发审批请求。
- 向 renderer 推送事件。

如果新增 app-server API，例如 `thread/list`、`thread/read`、`thread/resume`，优先在这里封装，再通过 IPC 暴露给 renderer。

## 9. 修改 Codex fork

本地 fork：

```text
C:\Users\Administrator\Desktop\code\codex-agent-workbench\codex-fork
```

远端 fork：

```text
https://github.com/theman6660/codex
```

当前 remote：

```text
origin   https://github.com/theman6660/codex.git
upstream https://github.com/openai/codex.git
```

如果要跟进官方更新：

```powershell
cd C:\Users\Administrator\Desktop\code\codex-agent-workbench\codex-fork
git fetch upstream
git merge upstream/main
```

## 10. 从源码构建 Codex 的建议

上游文档建议 Windows 源码构建走 WSL2。后续路线：

1. 安装 WSL2 Ubuntu。
2. 在 WSL2 中安装 Rust toolchain。
3. 进入 `codex-fork/codex-rs`。
4. 按 upstream `docs/install.md` 构建：

   ```bash
   cargo build
   cargo run --bin codex -- "explain this codebase"
   ```

5. 编译出可用二进制后，通过 `CODEX_AGENT_BACKEND_CMD` 接回桌面前端。

## 11. GitHub 发布建议

如果要把 workbench 发布成单独 GitHub 仓库，建议只发布外层项目，不把 `codex-fork/` 直接提交进去。

当前 `.gitignore` 已忽略：

```text
codex-fork/
```

推荐发布结构：

```text
README.md
docs/
agent-desktop/
.gitignore
```

如果需要记录 Codex fork 来源，在 README 中链接：

```text
https://github.com/theman6660/codex
```

不要把本地私有配置、API key、token、缓存文件提交到 GitHub。
