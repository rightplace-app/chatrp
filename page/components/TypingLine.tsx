import { typingText, type Typer } from "../lib/typing.js";

/** Three moving dots, for the page's own rows. */
export function TypingDots() {
  return (
    <span className="comp-chat__dots" aria-hidden>
      <span />
      <span />
      <span />
    </span>
  );
}

/** Who types here. It keeps its height when nobody does, so nothing jumps. */
export function TypingLine({ typers }: { typers: readonly Typer[] }) {
  const text = typingText(typers);
  return (
    <div className="comp-chat__typing" role="status">
      {text && (
        <>
          <TypingDots />
          <span className="comp-chat__typing-text">{text}</span>
        </>
      )}
    </div>
  );
}
