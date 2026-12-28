import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@rightplace/ui";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { ArrowUp, Paperclip, X } from "lucide-react";
import { errorText, type Api, type ChatCtx, type StagedFile } from "../lib/api.js";
import { MAX_FILES, sizeLabel, stageFiles, stagePaths } from "../lib/files.js";
import { FileIcon } from "./Attachments.js";
import { MessageBox } from "./MessageBox.js";

export interface ComposerProps {
  ctx: ChatCtx;
  api: Api;
  placeholder: string;
  disabled?: boolean;
  /** A Viewer sees why there is nothing to type in. */
  readOnly?: boolean;
  /** Changes when the composer belongs to another conversation; the draft of each is kept. */
  draftKey: string;
  /** Takes files dropped from the desktop anywhere on the page. One composer at a time. */
  takesDrops?: boolean;
  /** `id` names the message before it is written. */
  onSend: (body: string, files: StagedFile[], id: string) => Promise<void>;
  /** A key changed the text; `empty` when none is left. */
  onKey?: (empty: boolean) => void;
  /** The message was handed over, or could not be. */
  onSent?: (id: string | null) => void;
}

interface Draft {
  text: string;
  files: StagedFile[];
}
// Drafts of this page, by conversation. They live as long as the page.
const drafts = new Map<string, Draft>();
const EMPTY: Draft = { text: "", files: [] };

export function Composer({ ctx, api, placeholder, disabled, readOnly, draftKey, takesDrops, onSend, onKey, onSent }: ComposerProps) {
  const sdk = (ctx as unknown as AppletCtx).sdk;
  const [draft, setDraft] = useState<Draft>(() => drafts.get(draftKey) ?? EMPTY);
  const [sending, setSending] = useState(false);
  const [adding, setAdding] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const keyRef = useRef(draftKey);
  keyRef.current = draftKey;

  useEffect(() => {
    setDraft(drafts.get(draftKey) ?? EMPTY);
    setError(null);
  }, [draftKey]);

  /** Changes the draft of one conversation, which may no longer be the one shown. */
  const change = useCallback((key: string, make: (now: Draft) => Draft) => {
    const next = make(drafts.get(key) ?? EMPTY);
    if (next.text || next.files.length) drafts.set(key, next);
    else drafts.delete(key);
    if (key === keyRef.current) setDraft(next);
  }, []);

  const add = useCallback(
    async (stage: () => Promise<{ staged: StagedFile[]; problems: string[] }>) => {
      const key = keyRef.current;
      setAdding((n) => n + 1);
      setError(null);
      try {
        const { staged, problems } = await stage();
        const room = MAX_FILES - (drafts.get(key) ?? EMPTY).files.length;
        const extra = staged.slice(Math.max(0, room));
        for (const file of extra) void api.discardFile(file.file).catch(() => {});
        change(key, (now) => ({ ...now, files: [...now.files, ...staged.slice(0, Math.max(0, room))] }));
        const all = extra.length ? [...problems, `A message can carry up to ${MAX_FILES} files.`] : problems;
        if (all.length) setError(all.join(" "));
      } catch (err) {
        setError(`Could not add the file: ${errorText(err)}`);
      } finally {
        setAdding((n) => n - 1);
      }
    },
    [api, change],
  );

  const addBytes = useCallback((files: File[]) => files.length > 0 && void add(() => stageFiles(api, files)), [add, api]);
  const addPaths = useCallback(
    (paths: string[], problems: string[] = []) => void add(async () => ({ staged: await stagePaths(ctx as unknown as AppletCtx, api, paths), problems })),
    [add, api, ctx],
  );

  const choose = async () => {
    // RightPlace's own file dialog copies at any size; a web browser has only the page's.
    if (sdk.dialog?.openFile && sdk.localFiles?.copyInto) {
      try {
        const picked = await sdk.dialog.openFile({ multiple: true });
        const paths = picked == null ? [] : Array.isArray(picked) ? picked : [picked];
        if (paths.length) addPaths(paths);
        return;
      } catch {
        // Refused there: use the page's own picker.
      }
    }
    picker.current?.click();
  };

  // RightPlace's window takes a drop from the desktop before the page does and
  // tells the page under the pointer; each drop is read once.
  useEffect(() => {
    if (!takesDrops || readOnly || !sdk.drops) return;
    let last = "";
    return sdk.drops.on((drop) => {
      if (drop.receiptId === last) return;
      last = drop.receiptId;
      const problems = drop.directoryNames.map((name) => `${name} is a folder and was not added.`);
      sdk.localFiles
        ?.claimDrop(drop.receiptId)
        .then(({ files }) => addPaths(files, problems))
        .catch((err: unknown) => setError(`Could not read the dropped files: ${errorText(err)}`));
    });
  }, [takesDrops, readOnly, sdk, addPaths]);

  const remove = (file: StagedFile) => {
    change(draftKey, (now) => ({ ...now, files: now.files.filter((f) => f.file !== file.file) }));
    void api.discardFile(file.file).catch(() => {});
  };

  const canSend = !disabled && !sending && adding === 0 && (!!draft.text.trim() || draft.files.length > 0);
  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    const id = crypto.randomUUID();
    onSent?.(id);
    try {
      await onSend(draft.text.trimEnd(), draft.files, id);
      change(draftKey, () => EMPTY);
    } catch (err) {
      // The draft stays so nothing typed is lost.
      onSent?.(null);
      setError(`Could not send: ${errorText(err)}`);
    } finally {
      setSending(false);
    }
  };

  if (readOnly) return <div className="comp-chat__composer comp-chat__composer--read-only">You can read this chat, not write in it.</div>;

  return (
    <div
      className="comp-chat__composer"
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        if (!sdk.drops) addBytes(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="comp-chat__composer-box">
        {(draft.files.length > 0 || adding > 0) && (
          <div className="comp-chat__staged">
            {draft.files.map((f) => (
              <div key={f.file} className="comp-chat__chip" title={f.name}>
                {f.preview ? <img src={f.preview} alt="" /> : <FileIcon mime={f.mime} />}
                <span className="comp-chat__file-text">
                  <span className="comp-chat__file-name">{f.name}</span>
                  <span className="comp-chat__file-size">{sizeLabel(f.size)}</span>
                </span>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${f.name}`} title="Remove" onClick={() => remove(f)}>
                  <X />
                </Button>
              </div>
            ))}
            {adding > 0 && <div className="comp-chat__chip">Adding…</div>}
          </div>
        )}
        <div className="comp-chat__composer-row">
          <Button variant="ghost" size="icon" aria-label="Attach files" title="Attach files" disabled={disabled} onClick={() => void choose()}>
            <Paperclip />
          </Button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addBytes(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <MessageBox
            value={draft.text}
            placeholder={placeholder}
            onChange={(text) => {
              // The box also reports text it was given, for example another draft.
              if (text !== (drafts.get(draftKey) ?? EMPTY).text) onKey?.(!text.trim());
              change(draftKey, (now) => ({ ...now, text }));
            }}
            onSubmit={() => void send()}
            onPasteFiles={addBytes}
            focusKey={draftKey}
          />
          <Button size="icon" aria-label="Send" title="Send" onClick={() => void send()} disabled={!canSend}>
            <ArrowUp />
          </Button>
        </div>
      </div>
      {error && <div className="comp-chat__composer-error">{error}</div>}
    </div>
  );
}
