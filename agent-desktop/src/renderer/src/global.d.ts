import type { AgentDesktopApi } from "../../preload";

declare global {
  interface Window {
    agentDesktop: AgentDesktopApi;
  }
}
