import { useState } from "react";
import { Badge, Button, HeaderTooltip, MarkdownViewer } from "@rightplace/ui";
import { MessageSquareReply, Pencil, SmilePlus, Trash2 } from "lucide-react";
import type { ChatCtx, Message } from "../lib/api.js";
import { agoLabel, timeOf } from "../lib/format.js";
import { Attachments, type OpenFile } from "./Attachments.js";
import { useShownName } from "../lib/people.js";
import { Avatar } from "./Avatar.js";
import { MessageBox } from "./MessageBox.js";

const QUICK = ["👍", "❤️", "😂", "🎉", "👀", "✅"];

/** A line break typed in a message is a line break shown (Markdown joins lines). Code blocks keep theirs. */
export function withBreaks(text: string): string {
  let fenced = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return line;
      }
      return fenced || !line.trim() ? line : `${line}  `;
    })
    .join("\n");
}

export interface MessageItemProps {
  message: Message;
  /** False for a message that continues the one above (same author, minutes apart). */
  showHead: boolean;
  ctx: ChatCtx;
  /** Nothing can be written: no actions, and reactions only show. */
  readOnly: boolean;
  onOpenFile: OpenFile;
  onOpenLink: (url: string) => void;
  onReact: (message: Message, emoji: string) => void;
  onEdit: (message: Message, body: string) => Promise<void>;
  onDelete: (message: Message) => void;
  /** Absent inside the thread panel. */
  onOpenThread?: (message: Message) => void;
}

export function MessageItem({ message, showHead, ctx, readOnly, onOpenFile, onOpenLink, onReact, onEdit, onDelete, onOpenThread }: MessageItemProps) {
  const authorName = useShownName(message.author);
  const [draft, setDraft] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!draft?.trim() || saving) return;
    setSaving(true);
    try {
      await onEdit(message, draft);
      setDraft(null);
    } catch {
      // The page says why; the text stays in the box.
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`comp-chat__message${showHead ? " comp-chat__message--first" : ""}`}
      data-rp-id={message.id}
      data-rp-type="rightplace.chat.message"
      data-rp-label={`${authorName}: ${message.body.slice(0, 80) || message.attachments.map((a) => a.name).join(", ")}`}
      data-rp-source={ctx.resourceId}
      onMouseLeave={() => setPicking(false)}
    >
      {showHead ? <Avatar ctx={ctx} person={message.author} /> : <span className="comp-chat__gutter-time">{timeOf(message.createdAt)}</span>}
      <div className="comp-chat__message-main">
        {showHead && (
          <div className="comp-chat__message-head">
            <span className="comp-chat__author">{authorName}</span>
            {message.author.kind !== "user" && (
              <Badge variant="secondary" size="xs">
                Agent
              </Badge>
            )}
            <span className="comp-chat__time" title={new Date(message.createdAt).toLocaleString()}>
              {timeOf(message.createdAt)}
              {message.editedAt != null && !message.deleted && " · edited"}
            </span>
          </div>
        )}
        {draft !== null ? (
          <div className="comp-chat__edit">
            <div className="comp-chat__composer-box comp-chat__composer-box--edit">
              <MessageBox value={draft} onChange={setDraft} onSubmit={() => void save()} onCancel={() => setDraft(null)} focusKey={message.id} />
            </div>
            <div className="comp-chat__edit-buttons">
              <Button variant="outline" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button onClick={() => void save()} disabled={saving || !draft.trim()}>
                Save
              </Button>
            </div>
          </div>
        ) : message.deleted ? (
          <div className="comp-chat__deleted">This message was deleted.</div>
        ) : (
          <>
            {message.body && <MarkdownViewer className="comp-chat__body" markdown={withBreaks(message.body)} onOpenLink={onOpenLink} />}
            <Attachments ctx={ctx} attachments={message.attachments} onOpen={onOpenFile} />
            {!showHead && message.editedAt != null && <span className="comp-chat__edited">edited</span>}
          </>
        )}
        {message.reactions.length > 0 && (
          <div className="comp-chat__reactions">
            {message.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                className={`comp-chat__reaction${r.mine ? " comp-chat__reaction--mine" : ""}`}
                title={r.names.join(", ")}
                aria-pressed={r.mine}
                aria-label={`${r.emoji} ${r.count}`}
                disabled={readOnly}
                onClick={() => onReact(message, r.emoji)}
              >
                {r.emoji} <span>{r.count}</span>
              </button>
            ))}
          </div>
        )}
        {onOpenThread && message.replyCount > 0 && (
          <Button variant="ghost" className="comp-chat__replies" onClick={() => onOpenThread(message)}>
            <MessageSquareReply />
            {message.replyCount} {message.replyCount === 1 ? "reply" : "replies"}
            {message.lastReplyAt != null && <span className="comp-chat__replies-last">{agoLabel(message.lastReplyAt)}</span>}
          </Button>
        )}
      </div>
      {!readOnly && draft === null && !message.deleted && (
        <div className="comp-chat__actions" role="toolbar" aria-label="Message actions">
          {picking ? (
            QUICK.map((emoji) => (
              <Button
                key={emoji}
                variant="ghost"
                size="icon"
                aria-label={`React with ${emoji}`}
                onClick={() => {
                  setPicking(false);
                  onReact(message, emoji);
                }}
              >
                {emoji}
              </Button>
            ))
          ) : (
            <>
              <HeaderTooltip label="Add reaction" placement="above">
                <Button variant="ghost" size="icon" aria-label="Add reaction" onClick={() => setPicking(true)}>
                  <SmilePlus />
                </Button>
              </HeaderTooltip>
              {onOpenThread && (
                <HeaderTooltip label="Reply in thread" placement="above">
                  <Button variant="ghost" size="icon" aria-label="Reply in thread" onClick={() => onOpenThread(message)}>
                    <MessageSquareReply />
                  </Button>
                </HeaderTooltip>
              )}
              {message.mine && (
                <>
                  <HeaderTooltip label="Edit" placement="above">
                    <Button variant="ghost" size="icon" aria-label="Edit message" onClick={() => setDraft(message.body)}>
                      <Pencil />
                    </Button>
                  </HeaderTooltip>
                  <HeaderTooltip label="Delete" placement="above">
                    <Button variant="ghost" size="icon" aria-label="Delete message" onClick={() => onDelete(message)}>
                      <Trash2 />
                    </Button>
                  </HeaderTooltip>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** A message continues the one above when the same author wrote both within five minutes. */
export function continues(prev: Message | undefined, next: Message): boolean {
  return !!prev && !prev.deleted && prev.author.id === next.author.id && next.createdAt - prev.createdAt < 5 * 60_000;
}
