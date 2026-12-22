import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, useConfirm, useToast } from "@rightplace/ui";
import { useSidebarHost, type AppletCtx } from "@rightplace/applet-sdk/v2";
import { api as makeApi, errorText, type Channel, type ChatCtx, type Message } from "./lib/api.js";
import { dayKey, dayLabel } from "./lib/format.js";
import { useLive } from "./lib/useLive.js";
import { buildChatSidebarModel } from "./lib/chat-host-sidebar.js";
import { ChannelModal } from "./components/ChannelModal.js";
import { Composer } from "./components/Composer.js";
import { MessageItem, continues } from "./components/MessageItem.js";
import { ThreadPanel } from "./components/ThreadPanel.js";

const STATE_KEY = "chat:open";

interface Older {
  channelId: string;
  items: Message[];
  hasMore: boolean;
}

export default function ChatPage({ ctx }: { ctx: ChatCtx }) {
  const api = useMemo(() => makeApi(ctx), [ctx]);
  const toast = useToast();
  const confirm = useConfirm();

  const readBoot = useMemo(() => () => api.bootstrap(), [api]);
  const boot = useLive(ctx, readBoot);
  const channels = boot.data?.channels ?? [];

  const [channelId, setChannelId] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [modal, setModal] = useState<{ channel?: Channel } | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Message[] | null>(null);
  const [older, setOlder] = useState<Older | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  // What was open last time, for this Chat.
  useEffect(() => {
    let alive = true;
    const done = (raw: string | null | undefined) => {
      if (!alive) return;
      try {
        const saved = raw ? (JSON.parse(raw) as { channelId?: string }) : null;
        if (saved?.channelId) setChannelId(saved.channelId);
      } catch {
        // An unreadable value is the same as none.
      }
      setRestored(true);
    };
    const state = ctx.sdk?.appletState;
    if (!state) done(null);
    else state.get({ scopeKey: STATE_KEY, resourceId: ctx.resourceId }).then(done, () => done(null));
    return () => {
      alive = false;
    };
  }, [ctx]);

  const current = channels.find((c) => c.id === channelId) ?? null;

  // Nothing chosen, or the chosen channel is gone: open the first one.
  useEffect(() => {
    if (!restored || !boot.data || current) return;
    const first = channels.find((c) => c.id === "general") ?? channels[0];
    if (first) setChannelId(first.id);
  }, [restored, boot.data, current, channels]);

  const openChannel = useCallback(
    (id: string) => {
      setChannelId(id);
      setThreadId(null);
      setResults(null);
      void ctx.sdk?.appletState?.set({ scopeKey: STATE_KEY, resourceId: ctx.resourceId, value: JSON.stringify({ channelId: id }) })?.catch(() => {});
    },
    [ctx],
  );

  const activeId = current?.id ?? null;
  const readMessages = useMemo(() => (activeId ? () => api.listMessages(activeId) : null), [api, activeId]);
  const latest = useLive(ctx, readMessages);

  useEffect(() => setOlder(null), [activeId]);

  const messages = useMemo(() => {
    const page = latest.data?.messages ?? [];
    if (!older || older.channelId !== activeId) return page;
    const seen = new Set(page.map((m) => m.id));
    return [...older.items.filter((m) => !seen.has(m.id)), ...page];
  }, [latest.data, older, activeId]);
  const hasMore = older && older.channelId === activeId ? older.hasMore : (latest.data?.hasMore ?? false);

  const loadOlder = async () => {
    const first = messages[0];
    if (!activeId || !first || loadingOlder) return;
    setLoadingOlder(true);
    const el = timeline.current;
    const fromBottom = el ? el.scrollHeight - el.scrollTop : 0;
    try {
      const page = await api.listMessages(activeId, { createdAt: first.createdAt, id: first.id });
      setOlder((prev) => ({
        channelId: activeId,
        items: [...page.messages, ...(prev && prev.channelId === activeId ? prev.items : [])],
        hasMore: page.hasMore,
      }));
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - fromBottom;
      });
    } catch (err) {
      toast({ title: "Could not load earlier messages", message: errorText(err), severity: "error" });
    } finally {
      setLoadingOlder(false);
    }
  };

  // Keep the newest message in view unless the reader scrolled up.
  const timeline = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const lastId = messages[messages.length - 1]?.id;
  useEffect(() => {
    atBottom.current = true;
  }, [activeId]);
  useEffect(() => {
    const el = timeline.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [lastId, activeId, latest.loading]);

  // Reading a channel marks it read on this device.
  const unread = current?.unread ?? 0;
  useEffect(() => {
    if (!activeId || unread === 0 || !latest.data || document.visibilityState !== "visible") return;
    void api.markRead(activeId).catch(() => {});
  }, [api, activeId, unread, latest.data]);

  const onReact = useCallback(
    (message: Message, emoji: string) => {
      api.toggleReaction(message.id, emoji).catch((err) => toast({ title: "Could not react", message: errorText(err), severity: "error" }));
    },
    [api, toast],
  );
  const onEdit = useCallback(
    async (message: Message, body: string) => {
      try {
        await api.editMessage(message.id, body);
      } catch (err) {
        toast({ title: "Could not save the message", message: errorText(err), severity: "error" });
        throw err;
      }
    },
    [api, toast],
  );
  const onDelete = useCallback(
    async (message: Message) => {
      const ok = await confirm({ title: "Delete message?", description: "The message is removed for everyone in this chat.", confirmLabel: "Delete" });
      if (!ok) return;
      api.deleteMessage(message.id).catch((err) => toast({ title: "Could not delete the message", message: errorText(err), severity: "error" }));
    },
    [api, confirm, toast],
  );

  const runSearch = async () => {
    const text = query.trim();
    if (!text) return setResults(null);
    try {
      setResults((await api.search(text)).messages);
    } catch (err) {
      toast({ title: "Search failed", message: errorText(err), severity: "error" });
    }
  };

  const archive = async (channel: Channel) => {
    const ok = await confirm({ title: `Archive #${channel.name}?`, description: "The channel leaves the list. Its messages are kept.", confirmLabel: "Archive" });
    if (!ok) return;
    try {
      await api.archiveChannel(channel.id);
      setChannelId(null);
    } catch (err) {
      toast({ title: "Could not archive the channel", message: errorText(err), severity: "error" });
    }
  };

  const nameOf = (id: string) => channels.find((c) => c.id === id)?.name ?? "archived";

  const openResult = (m: Message) => {
    openChannel(m.channelId);
    setThreadId(m.parentId ?? (m.replyCount > 0 ? m.id : null));
  };

  // The channel list lives in RightPlace's own left sidebar (Applet sidebar).
  // The in-page rail below is only the fallback where that is not available.
  const [sideQuery, setSideQuery] = useState("");
  const [sideResults, setSideResults] = useState<Message[] | null>(null);
  useEffect(() => {
    const text = sideQuery.trim();
    if (!text) return setSideResults(null);
    let alive = true;
    api.search(text).then(
      (found) => alive && setSideResults(found.messages),
      () => alive && setSideResults([]),
    );
    return () => {
      alive = false;
    };
  }, [api, sideQuery, boot.data]);
  const sidebarModel = useMemo(
    () => (boot.data ? buildChatSidebarModel({ title: boot.data.name, channels, activeId, query: sideQuery, results: sideResults }) : null),
    [boot.data, channels, activeId, sideQuery, sideResults],
  );
  const { hostSidebar } = useSidebarHost({
    ctx: ctx as unknown as AppletCtx,
    model: sidebarModel,
    onAction: (action, host) => {
      if (action.type === "search") setSideQuery(action.query);
      else if (action.type === "select" && action.blockId === "search") {
        const found = sideResults?.find((m) => m.id === action.id);
        if (found) openResult(found);
      } else if (action.type === "select") openChannel(action.id);
      else if (action.type === "toolbar" && action.id === "newChannel") setModal({});
      else if (action.type === "contextMenu" && action.id) {
        const channel = channels.find((c) => c.id === action.id);
        if (!channel) return;
        host.presentMenu(action.token, [
          { label: "Details", onAction: () => setModal({ channel }) },
          ...(channel.id !== "general" ? [{ separator: true }, { label: "Archive", danger: true, onAction: () => void archive(channel) }] : []),
        ]);
      }
    },
  });

  return (
    <div className="comp-chat">
      {!hostSidebar && (
      <nav className="comp-chat__rail" aria-label="Channels">
        <div className="comp-chat__bar" style={{ height: "var(--toolbar-height)" }}>
          <span className="comp-chat__bar-title">{boot.data?.name ?? "Chat"}</span>
        </div>
        <div className="comp-chat__rail-search">
          <Input
            value={query}
            placeholder="Search messages"
            aria-label="Search messages"
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value) setResults(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) void runSearch();
              if (e.key === "Escape") {
                setQuery("");
                setResults(null);
              }
            }}
          />
        </div>
        <div className="comp-chat__rail-heading">
          <span>Channels</span>
          <Button variant="ghost" onClick={() => setModal({})} aria-label="Create a channel" title="Create a channel">
            +
          </Button>
        </div>
        <div className="comp-chat__channels">
          {boot.loading && !boot.data && <div className="comp-chat__empty">Loading…</div>}
          {boot.error != null && !boot.data && <div className="comp-chat__empty">The channels could not be loaded: {errorText(boot.error)}</div>}
          {channels.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`comp-chat__channel${c.id === activeId && !results ? " comp-chat__channel--active" : ""}${c.unread > 0 ? " comp-chat__channel--unread" : ""}`}
              aria-current={c.id === activeId ? "page" : undefined}
              data-rp-id={c.id}
              data-rp-type="rightplace.chat.channel"
              data-rp-label={`#${c.name}`}
              data-rp-source={ctx.resourceId}
              onClick={() => openChannel(c.id)}
            >
              <span className="comp-chat__channel-hash">#</span>
              <span className="comp-chat__channel-name">{c.name}</span>
              {c.unread > 0 && c.id !== activeId && <span className="comp-chat__badge">{c.unread > 99 ? "99+" : c.unread}</span>}
            </button>
          ))}
        </div>
      </nav>
      )}

      <section className="comp-chat__main">
        {results ? (
          <>
            <div className="comp-chat__bar" style={{ height: "var(--toolbar-height)" }}>
              <span className="comp-chat__bar-title">Search</span>
              <span className="comp-chat__bar-topic">
                {results.length} {results.length === 1 ? "message" : "messages"} for “{query.trim()}”
              </span>
              <span className="comp-chat__bar-spacer" />
              <Button
                variant="ghost"
                onClick={() => {
                  setResults(null);
                  setQuery("");
                }}
              >
                Close
              </Button>
            </div>
            <div className="comp-chat__timeline">
              {results.length === 0 && <div className="comp-chat__empty">No messages match.</div>}
              {results.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="comp-chat__result"
                  data-rp-id={m.id}
                  data-rp-type="rightplace.chat.message"
                  data-rp-label={`${m.author.name}: ${m.body.slice(0, 80)}`}
                  data-rp-source={ctx.resourceId}
                  onClick={() => openResult(m)}
                >
                  <div className="comp-chat__result-meta">
                    #{nameOf(m.channelId)} · {m.author.name} · {new Date(m.createdAt).toLocaleString()}
                  </div>
                  <div className="comp-chat__body">{m.body}</div>
                </button>
              ))}
            </div>
          </>
        ) : current ? (
          <>
            <div className="comp-chat__bar" style={{ height: "var(--toolbar-height)" }}>
              <span className="comp-chat__bar-title"># {current.name}</span>
              {current.topic && <span className="comp-chat__bar-topic">{current.topic}</span>}
              <span className="comp-chat__bar-spacer" />
              <Button variant="ghost" onClick={() => setModal({ channel: current })}>
                Details
              </Button>
              {current.id !== "general" && (
                <Button variant="ghost" onClick={() => void archive(current)}>
                  Archive
                </Button>
              )}
            </div>
            <div
              className="comp-chat__timeline"
              ref={timeline}
              onScroll={(e) => {
                const el = e.currentTarget;
                atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
              }}
            >
              {hasMore && (
                <div className="comp-chat__more">
                  <Button variant="ghost" onClick={() => void loadOlder()} disabled={loadingOlder}>
                    {loadingOlder ? "Loading…" : "Load earlier messages"}
                  </Button>
                </div>
              )}
              {latest.loading && !latest.data && <div className="comp-chat__empty">Loading messages…</div>}
              {latest.error != null && !latest.data && <div className="comp-chat__empty">The messages could not be loaded: {errorText(latest.error)}</div>}
              {latest.data && messages.length === 0 && <div className="comp-chat__empty">This is the start of #{current.name}. Write the first message.</div>}
              {messages.map((m, i) => {
                const prev = messages[i - 1];
                const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
                return (
                  <Fragment key={m.id}>
                    {newDay && <div className="comp-chat__day">{dayLabel(m.createdAt)}</div>}
                    <MessageItem
                      message={m}
                      showHead={newDay || !continues(prev, m)}
                      resourceId={ctx.resourceId}
                      onReact={onReact}
                      onEdit={onEdit}
                      onDelete={(msg) => void onDelete(msg)}
                      onOpenThread={(msg) => setThreadId(msg.id)}
                    />
                  </Fragment>
                );
              })}
            </div>
            <Composer
              placeholder={`Message #${current.name}`}
              draftKey={`channel:${current.id}`}
              onSend={async (body) => {
                atBottom.current = true;
                await api.postMessage(current.id, body);
                latest.reload();
              }}
            />
          </>
        ) : (
          <div className="comp-chat__empty">{boot.data ? "Choose a channel." : ""}</div>
        )}
      </section>

      {threadId && current && !results && (
        <ThreadPanel
          ctx={ctx}
          api={api}
          rootId={threadId}
          channelName={current.name}
          onClose={() => setThreadId(null)}
          onReact={onReact}
          onEdit={onEdit}
          onDelete={(msg) => void onDelete(msg)}
        />
      )}

      <ChannelModal
        open={!!modal}
        channel={modal?.channel}
        onClose={() => setModal(null)}
        onSave={async (name, topic) => {
          if (modal?.channel) await api.updateChannel(modal.channel.id, name, topic);
          else openChannel((await api.createChannel(name, topic)).id);
          boot.reload();
        }}
      />
    </div>
  );
}
