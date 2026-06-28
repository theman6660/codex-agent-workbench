# Codex Agent Workbench

一个用于个人二次开发的 Codex-style 桌面 Agent 实验台。

这个项目的目标不是复刻官方 Codex 桌面版，而是把开源 Codex CLI / app-server 作为可替换后端，再接一个轻量桌面前端，形成一个能继续改造的本地 Agent 工作台。

## 项目状态

- 已 fork 官方开源仓库：[theman6660/codex](https://github.com/theman6660/codex)
- 本地 fork 路径：`codex-fork/`
- 桌面客户端路径：`agent-desktop/`
- 当前前端技术栈：Electron + React + TypeScript + Vite
- 当前后端入口：`codex app-server --stdio`
- 当前可运行方式：使用 npm 分发的 `@openai/codex` 二进制
- 当前已支持：在桌面界面填写 API key、Base URL、模型名后直接启动
- 当前已支持：DeepSeek 文本模式，经本地 adapter 转接到 Codex Responses API
- 已验证：app-server 握手、线程创建、一次真实 turn 流式返回 `OK`

## 为什么这样做

官方 Codex CLI 是开源的，本地 app-server 协议也适合给富客户端使用。与其从零实现一个 Agent，不如先复用 Codex 的成熟结构：

- 线程 / turn / item 模型
- 工具调用与命令执行事件
- 文件修改与审批流
- app-server JSON-RPC-like 协议
- 可扩展的模型 provider / MCP / skills / config 体系

桌面版官方 App 本体不是本项目的复制目标。这个项目采用“后端可替换 + 前端自研”的路线，方便后续接入自有模型、改协议层、改审批策略、改 UI 和工作流。

## 目录结构

```text
codex-agent-workbench/
  README.md
  docs/
    TECHNICAL_PATH.md
    USAGE_GUIDE.md
  codex-fork/
    upstream Codex fork, ignored by this wrapper repo
  agent-desktop/
    Electron desktop client
```

## 核心链路

```text
React renderer
  -> Electron preload IPC facade
  -> Electron main IPC handlers
  -> CodexBridge
  -> codex app-server --stdio
  -> Codex agent runtime
```

前端不直接访问 app-server 进程。所有协议、进程生命周期、请求 id、流式事件、审批请求都集中在：

```text
agent-desktop/src/main/codexBridge.ts
```

## 快速运行

```powershell
cd C:\Users\Administrator\Desktop\code\codex-agent-workbench\agent-desktop
npm install
npm run dev
```

启动后：

1. 确认 Workspace 路径。
2. 第一次使用时，在 `API key` 输入框粘贴密钥。
3. 如需使用 OpenAI-compatible 入口，填写 `Base URL`，例如 `https://api.openai.com/v1`。
4. 按需填写 `Model`，例如 `gpt-5.2-codex`。
5. 点击 `Start` 启动本地 Codex app-server。
6. 在输入框发送任务。
7. 如果 app-server 请求命令或文件修改审批，在界面里选择 Accept / Decline / Cancel。

API key 会通过 app-server 的 `account/login/start` 保存到本机 Codex 登录状态，不会写入仓库，也不会显示在日志里。Base URL 当前写入 Codex 的 `openai_base_url` 配置，适用于支持 Codex 所需接口的 OpenAI-compatible 服务。

DeepSeek 用法：

1. Provider 选择 `DeepSeek`。
2. API key 粘贴 DeepSeek key。
3. Base URL 使用 `https://api.deepseek.com`。
4. Model 使用 `deepseek-v4-pro` 或 `deepseek-v4-flash`。
5. 点击 `Start`。

DeepSeek 模式不会把 key 写入 Codex 全局登录状态，而是在本应用内启动一个只监听 `127.0.0.1` 的临时 adapter，把 Codex `/responses` 请求转成 DeepSeek `/chat/completions` 请求。

## 文档

- [技术实现路径](docs/TECHNICAL_PATH.md)
- [使用与二次开发指南](docs/USAGE_GUIDE.md)
- [桌面客户端架构说明](agent-desktop/docs/ARCHITECTURE.md)

## 当前边界

- 当前没有修改 OpenAI 托管模型侧的安全策略。
- 当前没有从 Rust 源码编译 Codex；这台 Windows PowerShell 环境没有 Rust/Cargo，而 upstream 文档建议 Windows 源码构建走 WSL2。
- 当前不是完整桌面 App，只是最小可运行工作台。
- 当前没有打包安装器，先用开发模式迭代。
- Base URL 不是万能适配层；如果某个服务不支持 Codex 当前使用的 Responses API，需要继续改模型 provider。
- DeepSeek adapter 当前是文本模式优先：普通对话、解释代码、生成建议可用；自动工具调用和文件编辑还需要继续做 tool call 翻译。

## 后续路线

1. 完善桌面 UI：线程列表、历史记录、文件 diff、命令输出、审批详情。
2. 接入自定义模型 provider：从 `codex-fork/codex-rs/model-provider` 入手。
3. 深改 Agent 行为：调整 prompts、approval policy、sandbox、tool routing。
4. 继续完善本地配置面板：provider、权限模式、历史配置读取、配置重置。
5. 打包成 Windows 桌面应用。

## License

Apache-2.0
