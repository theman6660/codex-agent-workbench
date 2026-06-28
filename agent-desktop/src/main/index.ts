import { app, BrowserWindow, ipcMain, shell } from "electron";
import { join } from "node:path";
import { CodexBridge } from "./codexBridge";
import type { AgentStartOptions, AgentTurnOptions } from "./types";

const projectRoot = app.isPackaged ? app.getAppPath() : process.cwd();
const bridge = new CodexBridge(projectRoot);
let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 920,
    minHeight: 620,
    title: "Han Codex Agent",
    backgroundColor: "#111315",
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  bridge.on("event", (event) => {
    mainWindow?.webContents.send("agent:event", event);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

app.whenReady().then(() => {
  ipcMain.handle("agent:start", async (_event, options: AgentStartOptions) => bridge.start(options));
  ipcMain.handle("agent:turn", async (_event, options: AgentTurnOptions) => bridge.sendTurn(options));
  ipcMain.handle("agent:approval", async (_event, requestId: string | number, decision: "accept" | "decline" | "cancel") =>
    bridge.resolveApproval(requestId, decision)
  );
  ipcMain.handle("agent:stop", async () => bridge.stop());
  ipcMain.handle("agent:status", async () => bridge.getStatus());

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("before-quit", () => bridge.stop());

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
