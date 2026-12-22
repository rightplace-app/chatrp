// The text box for writing and editing a message: RightPlace's own Markdown
// input (as in Agent Chat), or the shared Textarea on a Core UI without it.

import { useEffect, useRef, type ForwardRefExoticComponent, type RefAttributes } from "react";
import { Textarea } from "@rightplace/ui";
import * as markdownEditor from "@rightplace/markdown-editor";
import type { MarkdownInputProps, MarkdownInputRef } from "@rightplace/markdown-editor";

const MarkdownInput = Reflect.get(markdownEditor, "MARKDOWN_INPUT")
  ? ((Reflect.get(markdownEditor, "MarkdownInput") as ForwardRefExoticComponent<MarkdownInputProps & RefAttributes<MarkdownInputRef>> | undefined) ?? null)
  : null;

export interface MessageBoxProps {
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  /** A paste that carries files. */
  onPasteFiles?: (files: File[]) => void;
  /** Focuses the box when it changes. */
  focusKey: string;
}

export function MessageBox({ value, placeholder, onChange, onSubmit, onCancel, onPasteFiles, focusKey }: MessageBoxProps) {
  const rich = useRef<MarkdownInputRef>(null);
  const plain = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (rich.current) rich.current.focus();
    else plain.current?.querySelector("textarea")?.focus();
  }, [focusKey]);

  if (MarkdownInput) {
    return (
      <MarkdownInput
        ref={rich}
        className="comp-chat__input"
        value={value}
        placeholder={placeholder}
        maxHeight={240}
        onChange={onChange}
        onSubmit={onSubmit}
        onPasteFiles={onPasteFiles}
        onKeyDownFirst={(event) => {
          if (event.key !== "Escape" || !onCancel) return false;
          onCancel();
          return true;
        }}
      />
    );
  }
  return (
    <div className="comp-chat__input" ref={plain}>
      <Textarea
        value={value}
        rows={Math.min(8, value.split("\n").length)}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length === 0 || !onPasteFiles) return;
          e.preventDefault();
          onPasteFiles(files);
        }}
        onKeyDown={(e) => {
          // WebKit reports the Enter that ends a Korean or Japanese syllable as key code 229.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") onCancel?.();
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onSubmit();
          }
        }}
      />
    </div>
  );
}
