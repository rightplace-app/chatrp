import { useState, type ReactNode } from "react";
import { Button, Textarea } from "@rightplace/ui";
import type { Message } from "../lib/api.js";
import { avatarColor, agoLabel, initial, timeOf } from "../lib/format.js";

const QUICK = ["👍", "❤️", "😂", "🎉", "👀", "✅"];
const URL = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]}'"])/g;

function withLinks(text: string): ReactNode[] {
  return text.split(URL).map((part, i) =>
    i % 2 === 1 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer noopener">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

export interface MessageItemProps {
  message: Message;
  /** False for a message that continues the one above (same author, minutes apart). */
  showHead: boolean;
  resourceId?: string;
  onReact: (message: Message, emoji: string) => void;
  onEdit: (message: Message, body: string) => Promise<void>;
  onDelete: (message: Message) => void;
  /** Absent inside the thread panel. */
  onOpenThread?: (message: Message) => void;
}

export function MessageItem({ message, showHead, resourceId, onReact, onEdit, onDelete, onOpenThread }: MessageItemProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!draft.trim() || saving) return;
    setSaving(true);
    try {
      await onEdit(message, draft);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`comp-chat__message${showHead ? " comp-chat__message--first" : ""}`}
      data-rp-id={message.id}
      data-rp-type="rightplace.chat.message"
      data-rp-label={`${message.author.name}: ${message.body.slice(0, 80)}`}
      data-rp-source={resourceId}
      onMouseLeave={() => setPicking(false)}
    >
      {showHead ? (
        <div className="comp-chat__avatar" style={{ background: avatarColor(message.author.id) }} aria-hidden="true">
          {initial(message.author.name)}
        </div>
      ) : (
        <div className="comp-chat__avatar-gap" />
      )}
      <div className="comp-chat__message-main">
        {showHead && (
          <div className="comp-chat__message-head">
            <span className="comp-chat__author">{message.author.name}</span>
            {message.author.kind !== "user" && <span className="comp-chat__tag">Agent</span>}
            <span className="comp-chat__time" title={new Date(message.createdAt).toLocaleString()}>
              {timeOf(message.createdAt)}
            </span>
          </div>
        )}
        {editing ? (
          <div className="comp-chat__edit">
            <Textarea
              value={draft}
              autoFocus
              rows={Math.min(8, draft.split("\n").length + 1)}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setEditing(false);
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void save();
                }
              }}
            />
            <div className="comp-chat__edit-buttons">
              <Button onClick={() => void save()} disabled={saving || !draft.trim()}>
                Save
              </Button>
              <Button variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : message.deleted ? (
          <div className="comp-chat__body comp-chat__body--deleted">This message was deleted.</div>
        ) : (
          <div className="comp-chat__body">
            {withLinks(message.body)}
            {message.editedAt != null && <span className="comp-chat__edited">(edited)</span>}
          </div>
        )}
        {message.reactions.length > 0 && (
          <div className="comp-chat__reactions">
            {message.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                className={`comp-chat__reaction${r.mine ? " comp-chat__reaction--mine" : ""}`}
                title={r.names.join(", ")}
                aria-label={`${r.emoji} ${r.count}, ${r.mine ? "remove your reaction" : "add your reaction"}`}
                onClick={() => onReact(message, r.emoji)}
              >
                <span>{r.emoji}</span>
                <span>{r.count}</span>
              </button>
            ))}
          </div>
        )}
        {onOpenThread && message.replyCount > 0 && (
          <button type="button" className="comp-chat__replies" onClick={() => onOpenThread(message)}>
            {message.replyCount} {message.replyCount === 1 ? "reply" : "replies"}
            {message.lastReplyAt != null && <span className="comp-chat__replies-last">Last reply {agoLabel(message.lastReplyAt)}</span>}
          </button>
        )}
      </div>
      {!editing && !message.deleted && (
        <div className="comp-chat__actions">
          {picking ? (
            QUICK.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="comp-chat__action"
                aria-label={`React with ${emoji}`}
                onClick={() => {
                  setPicking(false);
                  onReact(message, emoji);
                }}
              >
                {emoji}
              </button>
            ))
          ) : (
            <>
              <button type="button" className="comp-chat__action" title="Add reaction" aria-label="Add reaction" onClick={() => setPicking(true)}>
                🙂
              </button>
              {onOpenThread && (
                <button type="button" className="comp-chat__action" title="Reply in thread" onClick={() => onOpenThread(message)}>
                  Reply
                </button>
              )}
              {message.mine && (
                <>
                  <button
                    type="button"
                    className="comp-chat__action"
                    title="Edit message"
                    onClick={() => {
                      setDraft(message.body);
                      setEditing(true);
                    }}
                  >
                    Edit
                  </button>
                  <button type="button" className="comp-chat__action" title="Delete message" onClick={() => onDelete(message)}>
                    Delete
                  </button>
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
