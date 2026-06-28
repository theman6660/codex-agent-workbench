import { contextBridge, ipcRenderer } from "electron";
import type { AgentEvent, AgentStartOptions, AgentTurnOptions } from "../main/types";

const api = {
  startAgent: (options: AgentStartOptions) => ipcRenderer.invoke("agent:start", options),
  sendTurn: (options: AgentTurnOptions) => ipcRenderer.invoke("agent:turn", options),
  resolveApproval: (requestId: string | number, decision: "accept" | "decline" | "cancel") =>
    ipcRenderer.invoke("agent:approval", requestId, decision),
  stopAgent: () => ipcRenderer.invoke("agent:stop"),
  getStatus: () => ipcRenderer.invoke("agent:status"),
  onAgentEvent: (callback: (event: AgentEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AgentEvent) => callback(payload);
    ipcRenderer.on("agent:event", listener);
    return () => {
      ipcRenderer.removeListener("agent:event", listener);
    };
  }
};

contextBridge.exposeInMainWorld("agentDesktop", api);

export type AgentDesktopApi = typeof api;
