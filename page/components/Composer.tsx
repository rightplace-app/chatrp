import { useEffect, useRef, useState } from "react";
import { Button, Textarea } from "@rightplace/ui";
import { errorText } from "../lib/api.js";

export interface ComposerProps {
  placeholder: string;
  disabled?: boolean;
  /** Changes when the composer belongs to another conversation; the draft of each is kept. */
  draftKey: string;
  onSend: (body: string) => Promise<void>;
}

// Drafts of this page, by conversation. They live as long as the page.
const drafts = new Map<string, string>();

export function Composer({ placeholder, disabled, draftKey, onSend }: ComposerProps) {
  const [text, setText] = useState(() => drafts.get(draftKey) ?? "");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setText(drafts.get(draftKey) ?? "");
    setError(null);
    box.current?.querySelector("textarea")?.focus();
  }, [draftKey]);

  const change = (value: string) => {
    setText(value);
    if (value) drafts.set(draftKey, value);
    else drafts.delete(draftKey);
  };

  const send = async () => {
    const body = text.trimEnd();
    if (!body.trim() || sending || disabled) return;
    setSending(true);
    setError(null);
    try {
      await onSend(body);
      change("");
    } catch (err) {
      // The draft stays so nothing typed is lost.
      setError(`Could not send: ${errorText(err)}`);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="comp-chat__composer">
      <div className="comp-chat__composer-box" ref={box}>
        <Textarea
          value={text}
          rows={Math.min(8, Math.max(1, text.split("\n").length))}
          placeholder={placeholder}
          disabled={disabled}
          aria-label={placeholder}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <Button onClick={() => void send()} disabled={disabled || sending || !text.trim()}>
          Send
        </Button>
      </div>
      {error && <div className="comp-chat__composer-error">{error}</div>}
    </div>
  );
}
