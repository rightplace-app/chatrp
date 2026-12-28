// Calls to this Applet's own methods and the shapes they return.

import type { AppletViewActivityV1 } from "@rightplace/applet-sdk/v2";

export interface ChatCtx {
  resourceId?: string;
  tabPath?: string;
  /** What this account may do here; read it each time the page draws. An older RightPlace has none. */
  readonly resource?: { readonly access: "read" | "write"; readonly shared: boolean };
  /** Whether this tab is on screen. */
  readonly viewActivity?: Pick<AppletViewActivityV1, "getSnapshot" | "subscribe">;
  methods?: Record<string, (params?: unknown) => Promise<unknown>>;
  sdk?: {
    dataChanges?: { subscribe(listener: () => void): Promise<() => void> };
    resourceSync?: { onChanged?: (cb: (e: { revision?: number }) => void) => Promise<(() => void) | undefined> };
    /** Values that are never stored, between the computers that have this chat open. */
    ephemeral?: {
      open<T>(stream: string): Promise<{
        set(value: T | null): Promise<void>;
        subscribe(listener: (snapshot: { status: string; peers: { peerId: string; state: T }[] }) => void): () => void;
        close(): Promise<void>;
      }>;
    };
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

/** Someone who takes part in this chat. */
export interface Member extends Person {
  isMe: boolean;
  messageCount: number;
  lastMessageAt: number | null;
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

/** An emoji with everybody who gave it, or the text of one person. */
export interface Reaction {
  emoji?: string;
  count?: number;
  text?: string;
  /** When the text was given. */
  at?: number;
  mine: boolean;
  people: { id: string; name: string }[];
}
export type GivenReaction = { emoji: string } | { text: string };

export interface Attachment {
  id: string;
  /** Relative to this chat's folder (`files/...`), or null when it is not on this device. */
  file: string | null;
  /** `remote`: on Sync, downloaded when asked. `waiting`: no device has uploaded it yet. */
  state: "here" | "remote" | "downloading" | "waiting" | "lost";
  /** Why the last download failed. */
  code: string | null;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  /** A small JPEG as a data: address, for images. */
  preview: string | null;
}

/** A running upload or download, as `syncFiles` reports it. */
export interface Transfer {
  attachmentId: string;
  kind: "upload" | "download";
  state: "queued" | "uploading" | "downloading";
  bytesDone: number;
  bytesTotal: number;
}

/** A file that is in this chat's folder and not sent yet. */
export interface StagedFile {
  file: string;
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  preview?: string;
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
  attachments: Attachment[];
}

/** This account may read this chat and not write in it (a Viewer of a shared chat). */
export function readsOnly(ctx: ChatCtx): boolean {
  return ctx.resource?.access === "read";
}

export function errorCode(error: unknown): string {
  const e = error as { code?: string; message?: string } | undefined;
  return e?.code ?? e?.message ?? String(error);
}

const MESSAGES: Record<string, string> = {
  chat_channel_name_taken: "A channel with that name already exists.",
  chat_channel_name_invalid: "Enter a channel name of up to 80 characters.",
  chat_topic_too_long: "The topic can be up to 250 characters.",
  chat_message_too_long: "The message is too long. Shorten it and send again.",
  chat_message_deleted: "This message was deleted.",
  chat_reaction_emoji: "React with one emoji, or with a few words.",
  chat_reaction_text: "A reaction can be up to 256 characters.",
  chat_message_empty: "Type a message first.",
  chat_file_too_large: "A pasted or uploaded file can be up to 8 MB. Use the paper clip for a larger one.",
  chat_file_empty: "The file is empty.",
  chat_file_not_here: "This file is on another device. Download it first.",
  chat_file_not_uploaded: "No device that has this file has uploaded it yet.",
  attachments_not_synced: "Turn on Sync for this chat to download files from your other devices.",
  attachments_not_found: "This file is no longer on Sync.",
  attachments_corrupt: "The file arrived damaged. Download it again.",
  attachments_closed: "This chat was closed on this computer while the file was on its way.",
  attachments_upload_limited: "Today's uploads for this chat are used up. The file goes out tomorrow.",
  attachments_unavailable: "Sync could not be reached. Try again.",
  chat_too_many_files: "A message can carry up to 10 files.",
  chat_folder_missing: "This chat has no folder on this device yet.",
  chat_channel_archived: "This channel is archived.",
  resource_read_only: "You can read this chat, not write in it.",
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
    return (await fn({ resourceId: ctx.resourceId, ...params })) as T;
  };
  return {
    bootstrap: () => call<{ me: Person; name: string; channels: Channel[]; people: Member[] }>("bootstrap"),
    createChannel: (name: string, topic: string) => call<Channel>("createChannel", { name, topic }),
    updateChannel: (channelId: string, name: string, topic: string) => call<Channel>("updateChannel", { channelId, name, topic }),
    archiveChannel: (channelId: string) => call<Channel>("archiveChannel", { channelId, archived: true }),
    listMessages: (channelId: string, before?: { createdAt: number; id: string }) =>
      call<{ messages: Message[]; hasMore: boolean }>("listMessages", { channelId, ...(before ? { before } : {}) }),
    listThread: (messageId: string) => call<{ root: Message; replies: Message[] }>("listThread", { messageId }),
    postMessage: (id: string, channelId: string, body: string, files: StagedFile[] = [], parentId?: string) =>
      call<Message>("postMessage", {
        channelId,
        body,
        id,
        ...(parentId ? { parentId } : {}),
        ...(files.length ? { attachments: files.map(({ size: _size, ...file }) => file) } : {}),
      }),
    filesFolder: () => call<{ folder: string }>("filesFolder"),
    uploadFile: (name: string, data: string) => call<{ file: string; name: string; size: number }>("uploadFile", { name, data }),
    fileInfo: (file: string) => call<{ file: string; size: number }>("fileInfo", { file }),
    discardFile: (file: string) => call<{ ok: boolean }>("discardFile", { file }),
    downloadAttachment: (attachmentId: string) => call<{ state: string }>("downloadAttachment", { attachmentId }),
    cancelDownload: (attachmentId: string) => call<{ ok: boolean }>("cancelDownload", { attachmentId }),
    syncFiles: () => call<{ synced: boolean; active: Transfer[] }>("syncFiles"),
    attachmentPath: (attachmentId: string) => call<{ path: string; name: string }>("attachmentPath", { attachmentId }),
    editMessage: (messageId: string, body: string) => call<Message>("editMessage", { messageId, body }),
    deleteMessage: (messageId: string) => call<{ ok: boolean }>("deleteMessage", { messageId }),
    react: (messageId: string, given: GivenReaction, on: boolean) => call<Message>("toggleReaction", { messageId, ...given, on }),
    markRead: (channelId: string) => call<{ ok: boolean }>("markRead", { channelId }),
    messagesBy: (authorId: string) => call<{ messages: Message[] }>("search", { authorId, limit: 100 }),
  };
}

export type Api = ReturnType<typeof api>;
