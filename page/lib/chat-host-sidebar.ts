// The Chat menu in RightPlace's left sidebar (`ctx.sdk.workspaces.setSidebar`).
// Pure builders: the page owns the state, RightPlace draws the rows.

import type { SidebarItem, SidebarModel } from "@rightplace/applet-sdk/v2";
import type { Channel, Member } from "./api.js";

export interface ChatSidebarInput {
  title: string;
  channels: Channel[];
  people: Member[];
  activeChannelId: string | null;
  activePersonId: string | null;
  query: string;
  /** Profile pictures as small data: addresses, by account. */
  pictures?: ReadonlyMap<string, string>;
  /** Channels somebody types in, and how this RightPlace can show it. */
  typing?: ReadonlySet<string>;
  typingAs?: "typing" | "shimmer" | null;
  /** Nothing here makes or changes a channel. */
  readOnly?: boolean;
}

/** Row ids carry what they are, so one search list can hold both. */
export type SidebarTarget = { kind: "channel" | "person"; id: string };
const channelRow = (id: string) => `channel:${id}`;
const personRow = (id: string) => `person:${id}`;
export function targetOf(rowId: string): SidebarTarget | null {
  const at = rowId.indexOf(":");
  const kind = rowId.slice(0, at);
  return kind === "channel" || kind === "person" ? { kind, id: rowId.slice(at + 1) } : null;
}

/** The row flag for typing that this RightPlace draws: its own dots, or the older shimmer. */
export function typingFlag(features: readonly string[] | undefined): "typing" | "shimmer" | null {
  if (features?.includes("itemTyping")) return "typing";
  return features?.includes("itemShimmer") ? "shimmer" : null;
}

export function personLabel(person: Member): string {
  return person.isMe && person.kind === "user" ? `${person.name} (you)` : person.name;
}

function matches(name: string, query: string): boolean {
  return name.toLowerCase().includes(query.trim().replace(/^[#@]/, "").toLowerCase());
}

/** The channels and people whose name has the text. Messages are not searched here. */
export function filterChat(channels: Channel[], people: Member[], query: string): { channels: Channel[]; people: Member[] } {
  if (!query.trim()) return { channels, people };
  return { channels: channels.filter((c) => matches(c.name, query)), people: people.filter((p) => matches(personLabel(p), query)) };
}

export function buildChatSidebarModel(input: ChatSidebarInput): SidebarModel {
  const { title, channels, people, activeChannelId, activePersonId, query, pictures, typing, typingAs, readOnly } = input;
  const channelItem = (c: Channel): SidebarItem => ({
    id: channelRow(c.id),
    label: c.name,
    icon: "Hash",
    ...(c.unread > 0 && c.id !== activeChannelId ? { trailing: c.unread > 99 ? "99+" : String(c.unread) } : {}),
    // An SDK of before has no name for the newer flag.
    ...((typingAs && typing?.has(c.id) ? { [typingAs]: true } : {}) as Partial<SidebarItem>),
  });
  const personItem = (p: Member): SidebarItem => ({ id: personRow(p.id), label: personLabel(p), icon: p.kind === "user" ? "User" : "Bot", ...(pictures?.has(p.id) ? { iconImage: pictures.get(p.id) } : {}) });
  const found = filterChat(channels, people, query);
  return {
    title,
    toolbar: {
      search: {
        placeholder: "Search channels, people",
        query,
        results: query.trim() ? [...found.channels.map(channelItem), ...found.people.map(personItem)] : null,
      },
    },
    body: [
      {
        type: "section",
        id: "channels",
        label: "Channels",
        emptyText: "No channels yet.",
        actions: readOnly ? [] : [{ type: "button", id: "newChannel", icon: "Plus", label: "Create a channel" }],
        content: { type: "list", id: "channel-list", multiSelect: false, selected: activeChannelId ? [channelRow(activeChannelId)] : [], items: channels.map(channelItem) },
      },
      {
        type: "section",
        id: "people",
        label: "People",
        emptyText: "Nobody has written yet.",
        content: { type: "list", id: "people-list", multiSelect: false, selected: activePersonId ? [personRow(activePersonId)] : [], items: people.map(personItem) },
      },
    ],
  };
}
