// Putting files into this chat's folder and showing them.
//
// A file the person chose or dropped on this computer is copied by RightPlace
// itself (`localFiles.copyInto`), at any size. A pasted one, or any file in a
// web browser, is bytes in the page and goes through `uploadFile` (8 MB).

import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import type { Api, StagedFile } from "./api.js";

export const MAX_FILES = 10;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const PREVIEW_EDGE = 640;
/** Kept under the backend's 48 KiB of base64. */
const PREVIEW_BYTES = 34 * 1024;

const TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif", heic: "image/heic", bmp: "image/bmp",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
  pdf: "application/pdf", zip: "application/zip", txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json",
};

export function typeOf(name: string, given = ""): string {
  return given || TYPES[name.split(".").pop()?.toLowerCase() ?? ""] || "application/octet-stream";
}

export function isImage(mime: string): boolean {
  return mime.startsWith("image/");
}

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

/** By Resource: one page module can serve more than one chat. */
const bases = new Map<string, Promise<{ baseUrl: string; folder: string } | null>>();
function baseOf(ctx: AppletCtx) {
  const key = ctx.resourceId ?? "";
  let base = bases.get(key);
  if (!base) {
    base = (ctx.sdk.fileUrls?.base() ?? Promise.resolve(null)).catch(() => {
      // The folder is made with the first file: ask again next time.
      bases.delete(key);
      return null;
    });
    bases.set(key, base);
  }
  return base;
}

/** The absolute path of a file of this chat's folder on this device. */
export async function absolutePath(ctx: AppletCtx, file: string): Promise<string | null> {
  const found = await baseOf(ctx);
  if (!found) return null;
  const sep = found.folder.includes("\\") ? "\\" : "/";
  return [found.folder.replace(/[\\/]+$/, ""), ...file.split("/")].join(sep);
}

/** An address an `<img>` can load for a file of this chat's folder, or null where RightPlace gives none. */
export async function urlOf(ctx: AppletCtx, file: string): Promise<string | null> {
  const found = await baseOf(ctx);
  if (!found) return null;
  return `${found.baseUrl.replace(/\/$/, "")}/${file.split("/").map(encodeURIComponent).join("/")}`;
}

/** Width, height and a small JPEG of an image; nothing for one this page cannot draw. */
async function look(src: string): Promise<Pick<StagedFile, "width" | "height" | "preview">> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  try {
    await image.decode();
  } catch {
    return {};
  }
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (!width || !height) return {};
  const canvas = document.createElement("canvas");
  for (const [edge, quality] of [[PREVIEW_EDGE, 0.75], [PREVIEW_EDGE, 0.55], [420, 0.55], [280, 0.5]] as const) {
    const scale = Math.min(1, edge / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const paint = canvas.getContext("2d");
    if (!paint) break;
    paint.fillStyle = "#fff";
    paint.fillRect(0, 0, canvas.width, canvas.height);
    paint.drawImage(image, 0, 0, canvas.width, canvas.height);
    try {
      const preview = canvas.toDataURL("image/jpeg", quality);
      if (preview.startsWith("data:image/jpeg") && preview.length * 0.75 <= PREVIEW_BYTES) return { width, height, preview };
    } catch {
      break; // the picture may be shown but not read; send it without a preview
    }
  }
  return { width, height };
}

/** Uploads files the page holds as bytes. */
export async function stageFiles(api: Api, files: File[]): Promise<{ staged: StagedFile[]; problems: string[] }> {
  const staged: StagedFile[] = [];
  const problems: string[] = [];
  for (const file of files) {
    if (file.size > MAX_UPLOAD_BYTES) {
      problems.push(`${file.name} is larger than 8 MB. Use the paper clip in RightPlace for a larger file.`);
      continue;
    }
    if (file.size === 0) {
      problems.push(`${file.name} is empty.`);
      continue;
    }
    const mime = typeOf(file.name, file.type);
    const address = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error("The file could not be read"));
      reader.readAsDataURL(file);
    });
    const saved = await api.uploadFile(file.name, address.slice(address.indexOf(",") + 1));
    staged.push({ ...saved, mime, ...(isImage(mime) ? await look(address) : {}) });
  }
  return { staged, problems };
}

/** Has RightPlace copy files of this computer into the chat's folder. */
export async function stagePaths(ctx: AppletCtx, api: Api, paths: string[]): Promise<StagedFile[]> {
  const local = ctx.sdk.localFiles;
  if (!local || paths.length === 0) return [];
  await api.filesFolder();
  const folder = await absolutePath(ctx, "files");
  if (!folder) throw new Error("chat_folder_missing");
  const copies = await local.copyInto(paths, folder);
  return Promise.all(
    copies.map(async (copy, i) => {
      const file = `files/${baseName(copy)}`;
      const name = baseName(paths[i] ?? copy);
      const mime = typeOf(name);
      const [{ size }, src] = await Promise.all([api.fileInfo(file), isImage(mime) ? urlOf(ctx, file) : null]);
      return { file, name, mime, size, ...(src ? await look(src) : {}) };
    }),
  );
}
