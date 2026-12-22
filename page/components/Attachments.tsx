import { useEffect, useState } from "react";
import { Button, Modal } from "@rightplace/ui";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { ExternalLink, File, FileText, Film, Image as ImageIcon, Music, X } from "lucide-react";
import type { Attachment, ChatCtx } from "../lib/api.js";
import { isImage, sizeLabel, urlOf } from "../lib/files.js";

export type OpenFile = (attachment: Attachment) => void;

export function FileIcon({ mime, size = 16 }: { mime: string; size?: number }) {
  if (isImage(mime)) return <ImageIcon size={size} />;
  if (mime.startsWith("video/")) return <Film size={size} />;
  if (mime.startsWith("audio/")) return <Music size={size} />;
  if (mime.startsWith("text/") || mime === "application/pdf") return <FileText size={size} />;
  return <File size={size} />;
}

/** The original where this device has it, else the small picture that came with the message. */
function Picture({ ctx, attachment, className }: { ctx: ChatCtx; attachment: Attachment; className: string }) {
  const [src, setSrc] = useState<string | null>(attachment.preview);
  useEffect(() => {
    let alive = true;
    void urlOf(ctx as unknown as AppletCtx, attachment.file).then((url) => alive && url && setSrc(url));
    return () => {
      alive = false;
    };
  }, [ctx, attachment.file]);
  if (!src) return <ImageIcon size={24} />;
  return <img className={className} src={src} alt={attachment.name} onError={() => setSrc((now) => (now === attachment.preview ? null : attachment.preview))} />;
}

const MAX_W = 360;
const MAX_H = 260;
/** The place an image takes, known before it loads so the messages do not jump. */
function boxOf(a: Attachment): { width: number; height: number } {
  if (!a.width || !a.height) return { width: 200, height: 140 };
  const scale = Math.min(1, MAX_W / a.width, MAX_H / a.height);
  return { width: Math.max(48, Math.round(a.width * scale)), height: Math.max(48, Math.round(a.height * scale)) };
}

export function Attachments({ ctx, attachments, onOpen }: { ctx: ChatCtx; attachments: Attachment[]; onOpen: OpenFile }) {
  if (attachments.length === 0) return null;
  const images = attachments.filter((a) => isImage(a.mime) && (a.preview || a.width));
  const files = attachments.filter((a) => !images.includes(a));
  return (
    <div className="comp-chat__attachments">
      {images.length > 0 && (
        <div className="comp-chat__images">
          {images.map((a) => (
            <button key={a.id} type="button" className="comp-chat__image" style={boxOf(a)} title={a.name} aria-label={`Open ${a.name}`} onClick={() => onOpen(a)}>
              <Picture ctx={ctx} attachment={a} className="comp-chat__image-img" />
            </button>
          ))}
        </div>
      )}
      {files.map((a) => (
        <button key={a.id} type="button" className="comp-chat__file" title={`Open ${a.name}`} onClick={() => onOpen(a)}>
          <span className="comp-chat__file-icon">
            <FileIcon mime={a.mime} />
          </span>
          <span className="comp-chat__file-text">
            <span className="comp-chat__file-name">{a.name}</span>
            <span className="comp-chat__file-size">{sizeLabel(a.size)}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

export function ImageModal({ ctx, image, onOpenOutside, onClose }: { ctx: ChatCtx; image: Attachment | null; onOpenOutside: OpenFile; onClose: () => void }) {
  return (
    <Modal open={!!image} onClose={onClose} aria-label={image?.name ?? "Image"} maxWidth={1100} className="comp-chat-image flex flex-col overflow-hidden">
      {image && (
        <>
          <div className="comp-chat__bar" style={{ height: "var(--toolbar-height)" }}>
            <span className="comp-chat__bar-title">{image.name}</span>
            <span className="comp-chat__bar-topic">{sizeLabel(image.size)}</span>
            <span className="comp-chat__bar-spacer" />
            <Button variant="ghost" size="icon" aria-label="Open in the default app" title="Open in the default app" onClick={() => onOpenOutside(image)}>
              <ExternalLink />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Close" title="Close" onClick={onClose}>
              <X />
            </Button>
          </div>
          <div className="comp-chat-image__body">
            <Picture ctx={ctx} attachment={image} className="comp-chat-image__img" />
          </div>
        </>
      )}
    </Modal>
  );
}
