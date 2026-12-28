import { useEffect, useMemo, useRef } from "react";
import { Button } from "@rightplace/ui";
import { X } from "lucide-react";
import type { Api, ChatCtx, Message, StagedFile } from "../lib/api.js";
import { useLive } from "../lib/useLive.js";
import { Composer } from "./Composer.js";
import type { OpenFile } from "./Attachments.js";
import { MessageItem, continues, type MessageItemProps } from "./MessageItem.js";
import { TypingLine } from "./TypingLine.js";
import type { Typer } from "../lib/typing.js";

export interface ThreadPanelProps {
  ctx: ChatCtx;
  api: Api;
  readOnly: boolean;
  rootId: string;
  channelName: string;
  onClose: () => void;
  onOpenLink: (url: string) => void;
  onOpenFile: OpenFile;
  /** A reply with files was sent: its upload can start. */
  onFilesSent: () => void;
  /** Who types in this thread. */
  typers: readonly Typer[];
  onKey: (empty: boolean) => void;
  onSent: (id: string | null) => void;
  onReact: MessageItemProps["onReact"];
  onEdit: (message: Message, body: string) => Promise<void>;
  onDelete: (message: Message) => void;
}

export function ThreadPanel({ ctx, api, readOnly, rootId, channelName, onClose, onOpenLink, onOpenFile, onFilesSent, typers, onKey, onSent, onReact, onEdit, onDelete }: ThreadPanelProps) {
  const read = useMemo(() => () => api.listThread(rootId), [api, rootId]);
  const { data, error, loading, reload } = useLive(ctx, read);
  const list = useRef<HTMLDivElement>(null);
  const count = data?.replies.length ?? 0;
  // A reply that is here ends its own dots.
  const typing = useMemo(() => typers.filter((typer) => !data?.replies.some((reply) => reply.id === typer.sent)), [typers, data]);

  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count, rootId]);
  // A reaction or an edit makes the last reply longer: it stays in view for a reader who is at the end.
  const atBottom = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [data]);

  return (
    <aside className="comp-chat__thread" aria-label="Thread">
      <div className="comp-chat__bar" style={{ height: "var(--toolbar-height)" }}>
        <span className="comp-chat__bar-title">Thread</span>
        <span className="comp-chat__bar-topic">#{channelName}</span>
        <span className="comp-chat__bar-spacer" />
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close thread" title="Close thread">
          <X />
        </Button>
      </div>
      <div
        className="comp-chat__timeline"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {loading && !data && <div className="comp-chat__empty">Loading thread…</div>}
        {error != null && !data && <div className="comp-chat__empty">The thread could not be loaded.</div>}
        {data && (
          <>
            <MessageItem message={data.root} showHead ctx={ctx} readOnly={readOnly} onOpenLink={onOpenLink} onOpenFile={onOpenFile} onReact={onReact} onEdit={onEdit} onDelete={onDelete} />
            <div className="comp-chat__thread-count">
              {count} {count === 1 ? "reply" : "replies"}
            </div>
            {data.replies.map((m, i) => (
              <MessageItem
                key={m.id}
                message={m}
                showHead={!continues(data.replies[i - 1], m)}
                ctx={ctx}
                readOnly={readOnly}
                onOpenLink={onOpenLink}
                onOpenFile={onOpenFile}
                onReact={onReact}
                onEdit={onEdit}
                onDelete={onDelete}
              />
            ))}
          </>
        )}
      </div>
      <Composer
        ctx={ctx}
        api={api}
        readOnly={readOnly}
        takesDrops
        placeholder="Reply"
        draftKey={`thread:${rootId}`}
        disabled={!data || data.root.deleted && count === 0}
        onKey={onKey}
        onSent={onSent}
        onSend={async (body: string, files: StagedFile[], id: string) => {
          if (!data) return;
          await api.postMessage(id, data.root.channelId, body, files, rootId);
          if (files.length) onFilesSent();
          await reload();
        }}
      />
      <TypingLine typers={typing} />
    </aside>
  );
}
