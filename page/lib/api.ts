// Calls to this Applet's own methods and the shapes they return.

export interface ChatCtx {
  resourceId?: string;
  tabPath?: string;
  methods?: Record<string, (params?: unknown) => Promise<unknown>>;
  sdk?: {
    dataChanges?: { subscribe(listener: () => void): Promise<() => void> };
    resourceSync?: { onChanged?: (cb: (e: { revision?: number }) => void) => Promise<(() => void) | undefined> };
    appletState?: {
      get(args: { scopeKey?: string; resourceId?: string }): Promise<string | null>;
      set(args: { scopeKey?: string; resourceId?: string; value: string }): Promise<unknown>;
    };
  };
}

export interface Person {
  id: string;
  name: string;
  kind: string;
}

export interface Channel {
  id: string;
  name: string;
  topic: string;
  archived: boolean;
  unread: number;
  lastMessageAt: number | null;
  createdAt: number;
}

export interface Reaction {
  emoji: string;
  count: number;
  mine: boolean;
  names: string[];
}

export interface Message {
  id: string;
  channelId: string;
  parentId: string | null;
  author: Person;
  mine: boolean;
  body: string;
  createdAt: number;
  editedAt: number | null;
  deleted: boolean;
  replyCount: number;
  lastReplyAt: number | null;
  reactions: Reaction[];
}

// The person at this device (see backend `me`).
const ME = { author: "You", authorKind: "user" } as const;

export function errorCode(error: unknown): string {
  const e = error as { code?: string; message?: string } | undefined;
  return e?.code ?? e?.message ?? String(error);
}

const MESSAGES: Record<string, string> = {
  chat_channel_name_taken: "A channel with that name already exists.",
  chat_channel_name_invalid: "Enter a channel name of up to 80 characters.",
  chat_topic_too_long: "The topic can be up to 250 characters.",
  chat_message_too_long: "The message is too long. Shorten it and send again.",
  chat_message_empty: "Type a message first.",
  chat_channel_archived: "This channel is archived.",
  chat_not_author: "You can change only messages you wrote.",
};

export function errorText(error: unknown): string {
  const code = errorCode(error);
  for (const key of Object.keys(MESSAGES)) if (code.includes(key)) return MESSAGES[key];
  return code;
}

export function api(ctx: ChatCtx) {
  const call = async <T>(verb: string, params: Record<string, unknown> = {}): Promise<T> => {
    const fn = ctx.methods?.[`@rightplace/chat.${verb}`];
    if (typeof fn !== "function") throw new Error(`Chat method ${verb} is not available`);
    return (await fn({ resourceId: ctx.resourceId, ...ME, ...params })) as T;
  };
  return {
    bootstrap: () => call<{ me: Person; name: string; channels: Channel[] }>("bootstrap"),
    createChannel: (name: string, topic: string) => call<Channel>("createChannel", { name, topic }),
    updateChannel: (channelId: string, name: string, topic: string) => call<Channel>("updateChannel", { channelId, name, topic }),
    archiveChannel: (channelId: string) => call<Channel>("archiveChannel", { channelId, archived: true }),
    listMessages: (channelId: string, before?: { createdAt: number; id: string }) =>
      call<{ messages: Message[]; hasMore: boolean }>("listMessages", { channelId, ...(before ? { before } : {}) }),
    listThread: (messageId: string) => call<{ root: Message; replies: Message[] }>("listThread", { messageId }),
    postMessage: (channelId: string, body: string, parentId?: string) =>
      call<Message>("postMessage", { channelId, body, id: crypto.randomUUID(), ...(parentId ? { parentId } : {}) }),
    editMessage: (messageId: string, body: string) => call<Message>("editMessage", { messageId, body }),
    deleteMessage: (messageId: string) => call<{ ok: boolean }>("deleteMessage", { messageId }),
    toggleReaction: (messageId: string, emoji: string) => call<Message>("toggleReaction", { messageId, emoji }),
    markRead: (channelId: string) => call<{ ok: boolean }>("markRead", { channelId }),
    search: (query: string) => call<{ messages: Message[] }>("search", { query, limit: 50 }),
  };
}

export type Api = ReturnType<typeof api>;
