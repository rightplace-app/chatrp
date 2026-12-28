import { useState } from "react";
import { Badge, Button, HeaderTooltip, MarkdownViewer } from "@rightplace/ui";
import { MessageSquareReply, Pencil, Trash2 } from "lucide-react";
import type { ChatCtx, GivenReaction, Message } from "../lib/api.js";
import { agoLabel, timeOf } from "../lib/format.js";
import { Attachments, type OpenFile } from "./Attachments.js";
import { useShownName } from "../lib/people.js";
import { Avatar } from "./Avatar.js";
import { MessageBox } from "./MessageBox.js";
import { ReactButton, Reactions, closesOnLeave } from "./Reactions.js";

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
  /** Gives one, or takes it back (`on` false). */
  onReact: (message: Message, given: GivenReaction, on: boolean) => void;
  onEdit: (message: Message, body: string) => Promise<void>;
  onDelete: (message: Message) => void;
  /** Absent inside the thread panel. */
  onOpenThread?: (message: Message) => void;
}

export function MessageItem({ message, showHead, ctx, readOnly, onOpenFile, onOpenLink, onReact, onEdit, onDelete, onOpenThread }: MessageItemProps) {
  const authorName = useShownName(message.author);
  const [draft, setDraft] = useState<string | null>(null);
  const [reacting, setReacting] = useState(false);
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

  const acts = !readOnly && draft === null && !message.deleted;
  const react = (given: GivenReaction, on: boolean) => onReact(message, given, on);

  return (
    <div
      className={`comp-chat__message${showHead ? " comp-chat__message--first" : ""}`}
      data-rp-id={message.id}
      data-rp-type="rightplace.chat.message"
      data-rp-label={`${authorName}: ${message.body.slice(0, 80) || message.attachments.map((a) => a.name).join(", ")}`}
      data-rp-source={ctx.resourceId}
      onMouseLeave={closesOnLeave ? () => setReacting(false) : undefined}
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
        <Reactions ctx={ctx} reactions={message.reactions} onReact={readOnly || message.deleted ? undefined : react} onEditText={acts ? () => setReacting(true) : undefined} />
        {onOpenThread && message.replyCount > 0 && (
          <Button variant="ghost" className="comp-chat__replies" onClick={() => onOpenThread(message)}>
            <MessageSquareReply />
            {message.replyCount} {message.replyCount === 1 ? "reply" : "replies"}
            {message.lastReplyAt != null && <span className="comp-chat__replies-last">{agoLabel(message.lastReplyAt)}</span>}
          </Button>
        )}
      </div>
      {acts && (
        <div className={`comp-chat__actions${reacting ? " comp-chat__actions--open" : ""}`} role="toolbar" aria-label="Message actions">
          <ReactButton reactions={message.reactions} open={reacting} onOpen={setReacting} onReact={react} />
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
                <Button variant="ghost" size="icon" aria-label="Edit message" onClick={() => { setReacting(false); setDraft(message.body); }}>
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
        </div>
      )}
    </div>
  );
}

/** A message continues the one above when the same author wrote both within five minutes. */
export function continues(prev: Message | undefined, next: Message): boolean {
  return !!prev && !prev.deleted && prev.author.id === next.author.id && next.createdAt - prev.createdAt < 5 * 60_000;
}
