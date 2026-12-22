import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConfirmProvider, ToastProvider } from "@rightplace/ui";
import ChatPage from "./ChatPage.js";
import type { ChatCtx } from "./lib/api.js";
import { injectStyles } from "./styles.js";

export function mount(container: HTMLElement, ctx: ChatCtx) {
  // Settings, Agent and Automate tabs are RightPlace's own screens.
  if (ctx.tabPath === "settings" || ctx.tabPath === "agent" || ctx.tabPath === "automate") {
    return { unmount: () => {} };
  }
  injectStyles();
  const root = createRoot(container);
  root.render(createElement(ConfirmProvider, null, createElement(ToastProvider, null, createElement(ChatPage, { ctx }))));
  return { unmount: () => root.unmount() };
}
