// Scoped styles of the Chat page. Controls are RightPlace's shared components;
// this file only lays them out. Colours come from the theme. No hover
// transitions, no fixed text sizes, no monospace.

const STYLE_ID = "rightplace-chat-styles";
const LINE = "color-mix(in oklch, var(--foreground), transparent 90%)";
const HOVER = "color-mix(in oklch, var(--foreground), transparent 97%)";
const MUTED = "color-mix(in oklch, var(--foreground), transparent 35%)";

const CSS = `
.comp-chat { position: relative; display: flex; height: 100%; width: 100%; min-height: 0; color: var(--foreground); background: var(--background); }
.comp-chat__rail { width: 220px; flex-shrink: 0; display: flex; flex-direction: column; min-height: 0; border-right: 1px solid ${LINE}; }
.comp-chat__rail-search { padding: 8px; }
.comp-chat__rail-list { flex: 1; min-height: 0; overflow-y: auto; padding: 0 8px 8px; }
.comp-chat__rail-heading { display: flex; align-items: center; min-height: 28px; padding: 6px 4px 2px 8px; color: ${MUTED}; }
.comp-chat__rail-heading span { flex: 1; }
.comp-chat__rail-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.comp-chat__main { flex: 1; min-width: 0; display: flex; flex-direction: column; min-height: 0; }
.comp-chat__bar { display: flex; align-items: center; gap: 6px; padding: 0 8px 0 16px; flex-shrink: 0; border-bottom: 1px solid ${LINE}; }
.comp-chat__bar-icon { flex-shrink: 0; color: ${MUTED}; }
.comp-chat__bar-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.comp-chat__bar-topic { margin-left: 4px; color: ${MUTED}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.comp-chat__bar-spacer { flex: 1; }

.comp-chat__timeline { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 0 12px; }
.comp-chat__empty { padding: 32px 16px; text-align: center; color: ${MUTED}; }
.comp-chat__start { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; min-height: 100%; padding: 32px 16px; text-align: center; color: ${MUTED}; }
.comp-chat__start-title { margin-top: 4px; font-weight: 600; color: var(--foreground); }
.comp-chat__more { display: flex; justify-content: center; padding: 4px 0 8px; }
.comp-chat__day { display: flex; align-items: center; gap: 12px; padding: 12px 16px 4px; color: ${MUTED}; }
.comp-chat__day::before, .comp-chat__day::after { content: ""; flex: 1; height: 1px; background: ${LINE}; }

.comp-chat__message { position: relative; display: flex; gap: 10px; padding: 2px 16px; }
.comp-chat__message--first { padding-top: 8px; }
.comp-chat__message:hover, .comp-chat__message:focus-within { background: ${HOVER}; }
.comp-chat__avatar { margin-top: 2px; }
.comp-chat__avatar--agent { width: 32px; height: 32px; flex-shrink: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: color-mix(in oklch, var(--foreground), transparent 90%); }
.comp-chat__gutter-time { width: 32px; flex-shrink: 0; overflow: visible; white-space: nowrap; text-align: right; font-size: 10px; line-height: 20px; color: ${MUTED}; visibility: hidden; direction: rtl; }
.comp-chat__message:hover .comp-chat__gutter-time { visibility: visible; }
.comp-chat__message-main { flex: 1; min-width: 0; }
.comp-chat__message-head { display: flex; align-items: center; gap: 6px; line-height: 20px; }
.comp-chat__author { font-weight: 600; }
.comp-chat__time, .comp-chat__edited, .comp-chat__deleted { color: ${MUTED}; }
.comp-chat__deleted { font-style: italic; }
.comp-chat__body.comp-markdown-viewer { font-size: inherit; line-height: 20px; overflow-wrap: anywhere; }
.comp-chat__body.comp-markdown-viewer > :first-child { margin-top: 0; }
.comp-chat__body.comp-markdown-viewer > :last-child { margin-bottom: 0; }
.comp-chat__body.comp-markdown-viewer p, .comp-chat__body.comp-markdown-viewer li { line-height: 20px; }

.comp-chat__typing { display: flex; align-items: center; gap: 6px; height: 20px; flex-shrink: 0; margin-top: -6px; padding: 0 16px 4px; color: ${MUTED}; }
.comp-chat__typing-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.comp-chat__dots { display: inline-flex; align-items: center; gap: 3px; flex: none; }
.comp-chat__dots > span { width: 4px; height: 4px; border-radius: 9999px; background: currentColor; animation: comp-chat-typing 1.2s ease-in-out infinite; }
.comp-chat__dots > span:nth-child(2) { animation-delay: 0.15s; }
.comp-chat__dots > span:nth-child(3) { animation-delay: 0.3s; }
@keyframes comp-chat-typing { 0%, 60%, 100% { transform: translateY(0); } 30% { transform: translateY(-3px); } }
@media (prefers-reduced-motion: reduce) { .comp-chat__dots > span { animation: none; } }

.comp-chat__attachments { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; margin: 6px 0 2px; }
.comp-chat__images { display: flex; flex-wrap: wrap; gap: 6px; }
.comp-chat__image { display: flex; align-items: center; justify-content: center; max-width: 100%; padding: 0; overflow: hidden; border: 1px solid ${LINE}; border-radius: 8px; background: color-mix(in oklch, var(--foreground), transparent 96%); color: ${MUTED}; cursor: zoom-in; }
.comp-chat__image-img { display: block; width: 100%; height: 100%; object-fit: cover; }
.comp-chat__image-item { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; max-width: 100%; }
.comp-chat__transfer { display: inline-flex; align-items: center; gap: 6px; min-height: 24px; color: ${MUTED}; }
.comp-chat__transfer button { color: var(--foreground); }
.comp-chat__progress { width: 120px; height: 4px; accent-color: var(--primary); }
.comp-chat__file { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-width: 280px; max-width: 100%; padding: 8px 10px; border: 1px solid ${LINE}; border-radius: 8px; background: var(--card); }
.comp-chat__file-open { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.comp-chat__file-open:disabled { cursor: default; }
.comp-chat__file:has(.comp-chat__file-open:not(:disabled)):hover { background: ${HOVER}; }
.comp-chat__file-icon { display: flex; flex-shrink: 0; color: ${MUTED}; }
.comp-chat__file-text { display: flex; flex-direction: column; min-width: 0; line-height: 18px; }
.comp-chat__file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.comp-chat__file-size { color: ${MUTED}; }
.comp-chat__staged { display: flex; flex-wrap: wrap; gap: 6px; }
.comp-chat__chip { display: flex; align-items: center; gap: 8px; max-width: 240px; min-height: 44px; padding: 4px 6px; border: 1px solid ${LINE}; border-radius: 8px; }
.comp-chat__chip img { width: 34px; height: 34px; flex-shrink: 0; border-radius: 5px; object-fit: cover; }
.comp-chat-image__body { display: flex; align-items: center; justify-content: center; min-height: 0; padding: 12px; }
.comp-chat-image__img { display: block; max-width: 100%; max-height: calc(90vh - 5rem); border-radius: 6px; object-fit: contain; }

.comp-chat__reactions-shared { margin-top: 4px; }
.comp-chat__reactions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.comp-chat__reaction { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: 12px; border: 1px solid transparent; background: color-mix(in oklch, var(--foreground), transparent 94%); color: inherit; font: inherit; cursor: pointer; }
.comp-chat__reaction:hover { border-color: color-mix(in oklch, var(--foreground), transparent 75%); }
.comp-chat__reaction--mine, .comp-chat__reaction--mine:hover { border-color: var(--primary); background: color-mix(in oklch, var(--primary), transparent 88%); }
.comp-chat__reaction:disabled { cursor: default; }
.comp-chat__reaction-text { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.comp-chat__replies { margin: 4px 0 0 -8px; color: var(--primary); }
.comp-chat__replies-last { font-weight: 400; color: ${MUTED}; }
.comp-chat__actions { position: absolute; top: -14px; right: 16px; display: flex; opacity: 0; pointer-events: none; gap: 1px; padding: 2px; border-radius: 8px; border: 1px solid ${LINE}; background: var(--card); box-shadow: 0 1px 3px color-mix(in oklch, black, transparent 90%); z-index: 1; }
/* Hidden, not removed, so the keyboard can reach the buttons. */
.comp-chat__message:hover .comp-chat__actions, .comp-chat__message:focus-within .comp-chat__actions, .comp-chat__actions--open { opacity: 1; pointer-events: auto; }

.comp-chat__composer { flex-shrink: 0; padding: 0 16px 16px; }
.comp-chat__composer--read-only { padding-top: 12px; border-top: 1px solid ${LINE}; opacity: 0.7; }
.comp-chat__composer-row { display: flex; align-items: flex-end; gap: 6px; }
.comp-chat__composer-box { display: flex; flex-direction: column; gap: 8px; padding: 7px 8px; border: 1px solid ${LINE}; border-radius: 10px; background: var(--card); }
.comp-chat__composer-box:focus-within { border-color: color-mix(in oklch, var(--foreground), transparent 70%); }
.comp-chat__composer-box--edit { padding: 7px 12px; }
.comp-chat__composer-box--edit .comp-chat__input { align-self: stretch; }
.comp-chat__input { flex: 1; min-width: 0; align-self: center; }
.comp-chat__input.comp-markdown-input .cm-content { min-height: 0; padding-top: 2px; padding-bottom: 2px; }
.comp-chat__input textarea { width: 100%; min-height: 24px; max-height: 200px; resize: none; border: 0; outline: 0; box-shadow: none; background: transparent; padding: 2px 0; scrollbar-gutter: auto; }
.comp-chat__composer-error { padding: 4px 2px 0; color: var(--destructive); }
.comp-chat__edit { display: flex; flex-direction: column; gap: 6px; margin: 4px 0; }
.comp-chat__edit-buttons { display: flex; justify-content: flex-end; gap: 6px; }

.comp-chat__thread { width: 360px; flex-shrink: 0; display: flex; flex-direction: column; min-height: 0; border-left: 1px solid ${LINE}; }
.comp-chat__thread-count { display: flex; align-items: center; gap: 12px; padding: 8px 16px 4px; color: ${MUTED}; }
.comp-chat__thread-count::after { content: ""; flex: 1; height: 1px; background: ${LINE}; }

.comp-chat__result { display: flex; flex-direction: column; gap: 2px; width: 100%; padding: 8px 16px; border: 0; border-bottom: 1px solid ${LINE}; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.comp-chat__result:hover { background: ${HOVER}; }
.comp-chat__result-meta { color: ${MUTED}; }
.comp-chat__result-body { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }

.comp-chat-channel-form__row { display: flex; flex-direction: column; gap: 6px; }
.comp-chat-channel-form__error { margin: 0; padding: 8px 10px; border-radius: 6px; color: var(--destructive); background: color-mix(in oklch, var(--destructive), transparent 90%); }

@media (max-width: 900px) { .comp-chat__thread { position: absolute; right: 0; top: 0; bottom: 0; background: var(--background); z-index: 2; max-width: 100%; } }
`;

export function injectStyles(): void {
  if (typeof document === "undefined") return;
  document.getElementById(STYLE_ID)?.remove();
  const el = document.createElement("style");
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}
