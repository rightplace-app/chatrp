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
    <Modal open={open} onClose={onClose}>
      <div className="comp-chat__form">
        <div className="comp-chat__form-title">{channel ? "Channel details" : "Create a channel"}</div>
        <label className="comp-chat__form-row">
          <span>Name</span>
          <Input
            value={name}
            autoFocus
            placeholder="e.g. design-review"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) void save();
            }}
          />
        </label>
        <label className="comp-chat__form-row">
          <span>Topic (optional)</span>
          <Input value={topic} placeholder="What this channel is for" onChange={(e) => setTopic(e.target.value)} />
        </label>
        {error && <div className="comp-chat__form-error">{error}</div>}
        <div className="comp-chat__form-buttons">
          <Button variant="ghost" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" onClick={() => void save()} disabled={loading || !name.trim()}>
            {channel ? "Save" : "Create"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
