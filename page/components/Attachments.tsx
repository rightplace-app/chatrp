import { createContext, useContext, useEffect, useState } from "react";
import { Button, Modal } from "@rightplace/ui";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { Download, ExternalLink, File, FileText, Film, Image as ImageIcon, Music, X } from "lucide-react";
import { errorText, type Attachment, type ChatCtx, type Transfer } from "../lib/api.js";
import { isImage, sizeLabel, urlOf } from "../lib/files.js";

export type OpenFile = (attachment: Attachment) => void;

export interface FileActions {
  transfers: ReadonlyMap<string, Transfer>;
  download: (attachment: Attachment) => void;
  cancel: (attachment: Attachment) => void;
}
export const FileActionsContext = createContext<FileActions>({ transfers: new Map(), download: () => {}, cancel: () => {} });

export function FileIcon({ mime, size = 16 }: { mime: string; size?: number }) {
  if (isImage(mime)) return <ImageIcon size={size} />;
  if (mime.startsWith("video/")) return <Film size={size} />;
  if (mime.startsWith("audio/")) return <Music size={size} />;
  if (mime.startsWith("text/") || mime === "application/pdf") return <FileText size={size} />;
  return <File size={size} />;
}

/** The original when this device has it, else the thumbnail that came with the message. */
function Picture({ ctx, attachment, className }: { ctx: ChatCtx; attachment: Attachment; className: string }) {
  const [src, setSrc] = useState<string | null>(attachment.preview);
  useEffect(() => {
    let alive = true;
    if (!attachment.file) return setSrc(attachment.preview);
    void urlOf(ctx as unknown as AppletCtx, attachment.file).then((url) => alive && url && setSrc(url));
    return () => {
      alive = false;
    };
  }, [ctx, attachment.file, attachment.preview]);
  if (!src) return <ImageIcon size={24} />;
  return <img className={className} src={src} alt={attachment.name} onError={() => setSrc((now) => (now === attachment.preview ? null : attachment.preview))} />;
}

/** What stands beside an attachment that is not on this device, or on its way. */
function Remote({ attachment, compact }: { attachment: Attachment; compact?: boolean }) {
  const { transfers, download, cancel } = useContext(FileActionsContext);
  const transfer = transfers.get(attachment.id);
  const percent = transfer && transfer.bytesTotal > 0 ? Math.floor((transfer.bytesDone / transfer.bytesTotal) * 100) : 0;
  if (attachment.state === "downloading") {
    return (
      <span className="comp-chat__transfer" role="status">
        <progress className="comp-chat__progress" max={100} value={percent} aria-label={`Downloading ${attachment.name}`} />
        <span>{percent}%</span>
        <Button variant="ghost" size="icon-sm" aria-label={`Cancel the download of ${attachment.name}`} title="Cancel" onClick={() => cancel(attachment)}>
          <X />
        </Button>
      </span>
    );
  }
  if (attachment.state === "remote") {
    return (
      <span className="comp-chat__transfer">
        <Button variant="outline" onClick={() => download(attachment)} aria-label={`Download ${attachment.name}`} title={attachment.code ? errorText({ code: attachment.code }) : undefined}>
          <Download />
          {attachment.code ? "Try again" : "Download"}
        </Button>
        {!compact && <span>{sizeLabel(attachment.size)}</span>}
      </span>
    );
  }
  if (attachment.state === "waiting") return <span className="comp-chat__transfer">Waiting for a device that has this file</span>;
  if (attachment.state === "lost") return <span className="comp-chat__transfer">This file is no longer available</span>;
  // Here, and perhaps on its way to Sync.
  return transfer?.kind === "upload" ? <span className="comp-chat__transfer">Uploading {percent}%</span> : null;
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
  const images = attachments.filter((a) => isImage(a.mime) && (a.preview || (a.file && a.width)));
  const files = attachments.filter((a) => !images.includes(a));
  return (
    <div className="comp-chat__attachments">
      {images.length > 0 && (
        <div className="comp-chat__images">
          {images.map((a) => (
            <div key={a.id} className="comp-chat__image-item" data-rp-id={a.id} data-rp-type="rightplace.chat.file" data-rp-label={a.name} data-rp-source={ctx.resourceId}>
              <button type="button" className="comp-chat__image" style={boxOf(a)} title={a.name} aria-label={`Open ${a.name}`} onClick={() => onOpen(a)}>
                <Picture ctx={ctx} attachment={a} className="comp-chat__image-img" />
              </button>
              <Remote attachment={a} />
            </div>
          ))}
        </div>
      )}
      {files.map((a) => (
        <div key={a.id} className="comp-chat__file" data-rp-id={a.id} data-rp-type="rightplace.chat.file" data-rp-label={a.name} data-rp-source={ctx.resourceId}>
          <button type="button" className="comp-chat__file-open" title={a.file ? `Open ${a.name}` : a.name} disabled={!a.file} onClick={() => onOpen(a)}>
            <span className="comp-chat__file-icon">
              <FileIcon mime={a.mime} />
            </span>
            <span className="comp-chat__file-text">
              <span className="comp-chat__file-name">{a.name}</span>
              <span className="comp-chat__file-size">{sizeLabel(a.size)}</span>
            </span>
          </button>
          <Remote attachment={a} compact />
        </div>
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
            <Remote attachment={image} compact />
            {image.file && (
              <Button variant="ghost" size="icon" aria-label="Open in the default app" title="Open in the default app" onClick={() => onOpenOutside(image)}>
                <ExternalLink />
              </Button>
            )}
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
