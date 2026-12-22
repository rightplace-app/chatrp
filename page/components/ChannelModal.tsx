import { useEffect, useState } from "react";
import { Button, Input, Modal } from "@rightplace/ui";
import { errorText, type Channel } from "../lib/api.js";

export interface ChannelModalProps {
  open: boolean;
  /** The channel being changed; absent when creating one. */
  channel?: Channel;
  onClose: () => void;
  onSave: (name: string, topic: string) => Promise<void>;
}

export function ChannelModal({ open, channel, onClose, onSave }: ChannelModalProps) {
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(channel?.name ?? "");
    setTopic(channel?.topic ?? "");
    setError(null);
  }, [open, channel]);

  const save = async () => {
    if (!name.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      await onSave(name, topic);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth={420} aria-label={channel ? "Channel details" : "Create a channel"} className="comp-chat-channel-form overflow-hidden">
      <Modal.Header>{channel ? "Channel details" : "Create a channel"}</Modal.Header>
      <Modal.Body>
        <label className="comp-chat-channel-form__row">
          <span>Name</span>
          <Input
            value={name}
            placeholder="e.g. design-review"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) void save();
            }}
          />
        </label>
        <label className="comp-chat-channel-form__row">
          <span>Topic (optional)</span>
          <Input
            value={topic}
            placeholder="What this channel is for"
            onChange={(e) => setTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) void save();
            }}
          />
        </label>
        {error && <p className="comp-chat-channel-form__error">{error}</p>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline" size="lg" className="flex-1" onClick={onClose}>
          Cancel
        </Button>
        <Button size="lg" className="flex-1" onClick={() => void save()} disabled={loading || !name.trim()}>
          {channel ? "Save" : "Create"}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
