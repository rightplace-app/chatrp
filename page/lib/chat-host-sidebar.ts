// The Chat menu in RightPlace's left sidebar (`ctx.sdk.workspaces.setSidebar`).
// A pure builder: the page owns the state, RightPlace draws the rows.

import type { SidebarModel } from "@rightplace/applet-sdk/v2";
import type { Channel, Message } from "./api.js";

export interface ChatSidebarInput {
  title: string;
  channels: Channel[];
  activeId: string | null;
  query: string;
  /** Messages found for `query`; null shows the channels. */
  results: Message[] | null;
}

export function buildChatSidebarModel({ title, channels, activeId, query, results }: ChatSidebarInput): SidebarModel {
  const nameOf = (id: string) => channels.find((c) => c.id === id)?.name ?? "archived";
  return {
    title,
    toolbar: {
      search: {
        placeholder: "Search messages",
        query,
        results:
          results &&
          results.slice(0, 100).map((m) => ({
            id: m.id,
            label: m.body.replace(/\s+/g, " ").slice(0, 160),
            description: `#${nameOf(m.channelId)} · ${m.author.name}`,
            icon: "MessageSquare",
          })),
      },
      items: [{ type: "button", id: "newChannel", icon: "Plus", label: "Create a channel" }],
    },
    body: [
      {
        type: "section",
        id: "channels",
        label: "Channels",
        collapsible: true,
        collapsed: false,
        emptyText: "No channels yet.",
        content: {
          type: "list",
          id: "channel-list",
          multiSelect: false,
          selected: activeId ? [activeId] : [],
          items: channels.map((c) => ({
            id: c.id,
            label: c.name,
            icon: "Hash",
            ...(c.unread > 0 && c.id !== activeId ? { trailing: c.unread > 99 ? "99+" : String(c.unread) } : {}),
          })),
        },
      },
    ],
  } as SidebarModel;
}
