import { useEffect, useMemo, useRef } from "react";
import { Button } from "@rightplace/ui";
import type { Api, ChatCtx, Message } from "../lib/api.js";
import { useLive } from "../lib/useLive.js";
import { Composer } from "./Composer.js";
import { MessageItem, continues } from "./MessageItem.js";

export interface ThreadPanelProps {
  ctx: ChatCtx;
  api: Api;
  rootId: string;
  channelName: string;
  onClose: () => void;
  onReact: (message: Message, emoji: string) => void;
  onEdit: (message: Message, body: string) => Promise<void>;
  onDelete: (message: Message) => void;
}

export function ThreadPanel({ ctx, api, rootId, channelName, onClose, onReact, onEdit, onDelete }: ThreadPanelProps) {
  const read = useMemo(() => () => api.listThread(rootId), [api, rootId]);
  const { data, error, loading, reload } = useLive(ctx, read);
  const list = useRef<HTMLDivElement>(null);
  const count = data?.replies.length ?? 0;

  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count, rootId]);

  return (
    <aside className="comp-chat__thread" aria-label="Thread">
      <div className="comp-chat__bar" style={{ height: "var(--toolbar-height)" }}>
        <span className="comp-chat__bar-title">Thread</span>
        <span className="comp-chat__bar-topic">#{channelName}</span>
        <span className="comp-chat__bar-spacer" />
        <Button variant="ghost" onClick={onClose} aria-label="Close thread">
          Close
        </Button>
      </div>
      <div className="comp-chat__timeline" ref={list}>
        {loading && !data && <div className="comp-chat__empty">Loading thread…</div>}
        {error != null && !data && <div className="comp-chat__empty">The thread could not be loaded.</div>}
        {data && (
          <>
            <MessageItem message={data.root} showHead resourceId={ctx.resourceId} onReact={onReact} onEdit={onEdit} onDelete={onDelete} />
            <div className="comp-chat__thread-count">
              {count} {count === 1 ? "reply" : "replies"}
            </div>
            {data.replies.map((m, i) => (
              <MessageItem
                key={m.id}
                message={m}
                showHead={!continues(data.replies[i - 1], m)}
                resourceId={ctx.resourceId}
                onReact={onReact}
                onEdit={onEdit}
                onDelete={onDelete}
              />
            ))}
          </>
        )}
      </div>
      <Composer
        placeholder="Reply…"
        draftKey={`thread:${rootId}`}
        disabled={!data || data.root.deleted && count === 0}
        onSend={async (body) => {
          if (!data) return;
          await api.postMessage(data.root.channelId, body, rootId);
          reload();
        }}
      />
    </aside>
  );
}
