// Scoped styles of the Chat page. Colours come from the theme; derived tints
// use color-mix. No hover transitions, no fixed text sizes, no monospace.

const STYLE_ID = "rightplace-chat-styles";
const LINE = "color-mix(in oklch, var(--foreground), transparent 90%)";
const HOVER = "color-mix(in oklch, var(--foreground), transparent 95%)";
const ACTIVE = "color-mix(in oklch, var(--primary, var(--foreground)), transparent 82%)";

const CSS = `
.comp-chat { display: flex; height: 100%; width: 100%; min-height: 0; color: var(--foreground); background: var(--background); }
.comp-chat__rail { width: 220px; flex-shrink: 0; display: flex; flex-direction: column; min-height: 0; border-right: 1px solid ${LINE}; }
.comp-chat__bar { display: flex; align-items: center; gap: 6px; padding: 0 10px; flex-shrink: 0; border-bottom: 1px solid ${LINE}; }
.comp-chat__bar-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.comp-chat__bar-topic { opacity: 0.75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.comp-chat__bar-spacer { flex: 1; }
.comp-chat__rail-search { padding: 8px 8px 4px; }
.comp-chat__rail-heading { display: flex; align-items: center; padding: 8px 10px 4px; font-weight: 600; opacity: 0.75; }
.comp-chat__rail-heading span { flex: 1; }
.comp-chat__channels { flex: 1; min-height: 0; overflow-y: auto; padding: 0 6px 8px; }
.comp-chat__channel { display: flex; align-items: center; gap: 6px; width: 100%; padding: 4px 8px; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.comp-chat__channel:hover { background: ${HOVER}; }
.comp-chat__channel--active, .comp-chat__channel--active:hover { background: ${ACTIVE}; }
.comp-chat__channel--unread .comp-chat__channel-name { font-weight: 700; }
.comp-chat__channel-hash { opacity: 0.7; }
.comp-chat__channel-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.comp-chat__badge { min-width: 18px; padding: 0 5px; border-radius: 9px; text-align: center; font-size: 11px; line-height: 18px; font-weight: 600; background: var(--primary, var(--foreground)); color: var(--primary-foreground, var(--background)); }
.comp-chat__main { flex: 1; min-width: 0; display: flex; flex-direction: column; min-height: 0; }
.comp-chat__timeline { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 0 4px; }
.comp-chat__empty { padding: 32px 16px; text-align: center; opacity: 0.75; }
.comp-chat__more { display: flex; justify-content: center; padding: 4px 0 8px; }
.comp-chat__day { display: flex; align-items: center; gap: 10px; padding: 8px 16px 4px; font-weight: 600; opacity: 0.75; }
.comp-chat__day::before, .comp-chat__day::after { content: ""; flex: 1; height: 1px; background: ${LINE}; }
.comp-chat__message { position: relative; display: flex; gap: 10px; padding: 3px 16px; }
.comp-chat__message:hover { background: ${HOVER}; }
.comp-chat__message--first { padding-top: 8px; }
.comp-chat__avatar { width: 32px; height: 32px; flex-shrink: 0; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-weight: 700; color: #fff; }
.comp-chat__avatar-gap { width: 32px; flex-shrink: 0; }
.comp-chat__message-main { flex: 1; min-width: 0; }
.comp-chat__message-head { display: flex; align-items: baseline; gap: 8px; }
.comp-chat__author { font-weight: 700; }
.comp-chat__tag { padding: 0 5px; border-radius: 4px; font-size: 11px; line-height: 16px; border: 1px solid ${LINE}; opacity: 0.8; }
.comp-chat__time { opacity: 0.7; }
.comp-chat__body { white-space: pre-wrap; overflow-wrap: anywhere; }
.comp-chat__body a { color: var(--primary, inherit); text-decoration: underline; }
.comp-chat__body--deleted { opacity: 0.7; font-style: italic; }
.comp-chat__edited { opacity: 0.7; margin-left: 6px; }
.comp-chat__reactions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.comp-chat__reaction { display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border-radius: 10px; border: 1px solid ${LINE}; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.comp-chat__reaction:hover { background: ${HOVER}; }
.comp-chat__reaction--mine { background: ${ACTIVE}; border-color: var(--primary, var(--foreground)); }
.comp-chat__replies { display: inline-flex; align-items: center; gap: 6px; margin-top: 4px; padding: 2px 6px; border: 0; border-radius: 6px; background: transparent; color: var(--primary, inherit); font: inherit; font-weight: 600; cursor: pointer; }
.comp-chat__replies:hover { background: ${HOVER}; }
.comp-chat__replies-last { color: var(--foreground); opacity: 0.7; font-weight: 400; }
.comp-chat__actions { position: absolute; top: -12px; right: 16px; display: none; gap: 2px; padding: 2px; border-radius: 8px; border: 1px solid ${LINE}; background: var(--card, var(--background)); z-index: 1; }
.comp-chat__message:hover .comp-chat__actions, .comp-chat__message:focus-within .comp-chat__actions { display: flex; }
.comp-chat__action { display: inline-flex; align-items: center; justify-content: center; min-width: 26px; height: 26px; padding: 0 4px; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.comp-chat__action:hover { background: ${HOVER}; }
.comp-chat__edit { display: flex; flex-direction: column; gap: 6px; margin: 2px 0; }
.comp-chat__edit-buttons { display: flex; gap: 6px; }
.comp-chat__composer { flex-shrink: 0; padding: 4px 16px 12px; }
.comp-chat__composer-box { display: flex; align-items: flex-end; gap: 8px; padding: 6px 8px; border: 1px solid ${LINE}; border-radius: 8px; background: var(--card, var(--background)); }
.comp-chat__composer-box:focus-within { border-color: var(--primary, var(--foreground)); }
.comp-chat__composer-box textarea { flex: 1; min-height: 24px; max-height: 200px; resize: none; border: 0; outline: 0; box-shadow: none; background: transparent; padding: 2px 0; }
.comp-chat__composer-error { padding: 4px 2px 0; color: var(--destructive, #ef4444); }
.comp-chat__thread { width: 360px; flex-shrink: 0; display: flex; flex-direction: column; min-height: 0; border-left: 1px solid ${LINE}; }
.comp-chat__thread-count { display: flex; align-items: center; gap: 10px; padding: 6px 16px; opacity: 0.75; }
.comp-chat__thread-count::after { content: ""; flex: 1; height: 1px; background: ${LINE}; }
.comp-chat__form { display: flex; flex-direction: column; gap: 12px; padding: 4px; }
.comp-chat__form-title { font-weight: 600; }
.comp-chat__form-row { display: flex; flex-direction: column; gap: 4px; }
.comp-chat__form-error { color: var(--destructive, #ef4444); }
.comp-chat__form-buttons { display: flex; gap: 8px; }
.comp-chat__form-buttons > * { flex: 1; }
.comp-chat__result { display: block; width: 100%; padding: 6px 10px; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.comp-chat__result:hover { background: ${HOVER}; }
.comp-chat__result-meta { opacity: 0.75; }
@media (max-width: 900px) { .comp-chat__thread { position: absolute; right: 0; top: 0; bottom: 0; background: var(--background); z-index: 2; max-width: 100%; } .comp-chat { position: relative; } }
`;

export function injectStyles(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}
