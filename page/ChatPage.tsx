import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SearchInput,
  SidebarMenuItem,
  useConfirm,
  useToast,
} from "@rightplace/ui";
import { Bot, Ellipsis, Hash, Plus, User, X } from "lucide-react";
import { useSidebarHost, type AppletCtx } from "@rightplace/applet-sdk/v2";
import { api as makeApi, errorText, readsOnly, type Attachment, type Channel, type ChatCtx, type GivenReaction, type Message } from "./lib/api.js";
import { absolutePath, isImage } from "./lib/files.js";
import { useTransfers } from "./lib/useTransfers.js";
import { useTyping } from "./lib/useTyping.js";
import { membersOf, PeopleContext, usePeople, useRowPictures } from "./lib/people.js";
import { agoLabel, dayKey, dayLabel } from "./lib/format.js";
import { useLive } from "./lib/useLive.js";
import { buildChatSidebarModel, filterChat, personLabel, targetOf, typingFlag } from "./lib/chat-host-sidebar.js";
import { openWebLink } from "./lib/openLink.js";
import { FileActionsContext, ImageModal } from "./components/Attachments.js";
import { ChannelModal } from "./components/ChannelModal.js";
import { Composer } from "./components/Composer.js";
import { MessageItem, continues } from "./components/MessageItem.js";
import { ThreadPanel } from "./components/ThreadPanel.js";
import { TypingDots, TypingLine } from "./components/TypingLine.js";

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
  const channels = useMemo(() => boot.data?.channels ?? [], [boot.data]);
  const { people: here } = usePeople(ctx);
  const rowPictures = useRowPictures(here);
  // Read on each draw: the owner can change it while the page is open.
  const readOnly = readsOnly(ctx);
  const people = useMemo(() => membersOf(here, boot.data?.people ?? []), [here, boot.data]);

  const [channelId, setChannelId] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [modal, setModal] = useState<{ channel?: Channel } | null>(null);
  const [query, setQuery] = useState("");
  /** Whose messages are shown in place of the channel. */
  const [personId, setPersonId] = useState<string | null>(null);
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
      setPersonId(null);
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

  // Who types, here and in the other channels.
  const arrived = useMemo(() => new Set(messages.map((m) => m.id)), [messages]);
  const { typers, onKey, onSent, onStop } = useTyping(ctx, { people: here, channels, arrived, readOnly });
  const typedIn = typers.map((t) => t.channelId).sort().join("\n");
  const typingIn = useMemo(() => new Set(typedIn ? typedIn.split("\n") : []), [typedIn]);
  const typingFor = (threadIn: string | null) => ({
    onKey: (empty: boolean) => (empty || !activeId ? onStop() : onKey(activeId, threadIn)),
    onSent: (id: string | null) => (id ? onSent(id) : onStop()),
  });
  // Another conversation is open: what was typed in the last one has ended.
  useEffect(() => onStop, [activeId, threadId, personId, onStop]);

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

  // Keep the newest message in view unless the reader scrolled up. Not only a new
  // message makes the list longer: a reaction or an edit of the last one does too.
  const timeline = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    atBottom.current = true;
  }, [activeId]);
  useEffect(() => {
    const el = timeline.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [latest.data, activeId, latest.loading]);

  // The composer grows with its text and files, which shortens the timeline.
  const showsChannel = !!activeId && !personId;
  useEffect(() => {
    const el = timeline.current;
    if (!el || !showsChannel) return;
    const watch = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [showsChannel, activeId]);

  // Reading a channel marks it read on this device.
  const unread = current?.unread ?? 0;
  useEffect(() => {
    if (!activeId || unread === 0 || !latest.data || document.visibilityState !== "visible") return;
    void api.markRead(activeId).catch(() => {});
  }, [api, activeId, unread, latest.data]);

  const onReact = useCallback(
    (message: Message, given: GivenReaction, on: boolean) => {
      api.react(message.id, given, on).catch((err) => toast({ title: "Could not react", message: errorText(err), severity: "error" }));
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

  /** The image as it was opened, for one that is in a thread and not in the lists here. */
  const openedImage = useRef<Attachment | null>(null);
  const person = people.find((p) => p.id === personId) ?? null;
  const openPerson = useCallback((id: string) => {
    setPersonId(id);
    setThreadId(null);
  }, []);
  const readPerson = useMemo(() => (personId ? () => api.messagesBy(personId) : null), [api, personId]);
  const theirs = useLive(ctx, readPerson);

  const onOpenLink = useCallback((url: string) => void openWebLink(ctx as unknown as AppletCtx, url), [ctx]);

  // Uploads and downloads of this chat's files. A pass writes rows, and each
  // write refreshes the messages (`dataChanges`).
  const { transfers, kick } = useTransfers(ctx, api);
  // Files that something else than this page sent or asked for (an agent here,
  // another window) go on now and not at the next quiet pass.
  const moving = (latest.data?.messages ?? [])
    .flatMap((m) => m.attachments.filter((a) => a.state === "here" || a.state === "downloading").map((a) => `${a.id}:${a.state}`))
    .join();
  // Also when one is gone: its message was deleted.
  useEffect(() => kick(), [moving, kick]);
  const onDelete = useCallback(
    async (message: Message) => {
      const ok = await confirm({ title: "Delete message?", description: "The message is removed for everyone in this chat.", confirmLabel: "Delete" });
      if (!ok) return;
      api.deleteMessage(message.id).then(kick, (err) => toast({ title: "Could not delete the message", message: errorText(err), severity: "error" }));
    },
    [api, confirm, toast, kick],
  );
  const fileActions = useMemo(
    () => ({
      transfers,
      download: (attachment: Attachment) => {
        api.downloadAttachment(attachment.id).then(kick, (err) => toast({ title: `Could not download ${attachment.name}`, message: errorText(err), severity: "error" }));
      },
      cancel: (attachment: Attachment) => {
        api.cancelDownload(attachment.id).then(kick, (err) => toast({ title: "Could not cancel the download", message: errorText(err), severity: "error" }));
      },
    }),
    [transfers, kick, api, toast],
  );

  const [imageId, setImageId] = useState<string | null>(null);
  // The row as it is now: a download that ends while the image is open shows.
  const image = useMemo(() => {
    if (!imageId) return null;
    const shown = [...messages, ...(theirs.data?.messages ?? [])].flatMap((m) => m.attachments);
    return shown.find((a) => a.id === imageId) ?? openedImage.current;
  }, [imageId, messages, theirs.data]);
  const openOutside = useCallback(
    async (attachment: Attachment) => {
      try {
        await api.attachmentPath(attachment.id); // refuses a file that is not on this device
        const path = attachment.file && (await absolutePath(ctx as unknown as AppletCtx, attachment.file));
        const local = (ctx as unknown as AppletCtx).sdk.localFiles;
        if (!local || !path) throw new Error("Files open in the RightPlace app.");
        await local.openPath(path);
      } catch (err) {
        toast({ title: `Could not open ${attachment.name}`, message: errorText(err), severity: "error" });
      }
    },
    [api, ctx, toast],
  );
  const onOpenFile = useCallback(
    (a: Attachment) => {
      if (!isImage(a.mime) || !(a.preview || a.width)) return void openOutside(a);
      openedImage.current = a;
      setImageId(a.id);
    },
    [openOutside],
  );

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

  const openMessage = (m: Message) => {
    openChannel(m.channelId);
    setThreadId(m.parentId ?? (m.replyCount > 0 ? m.id : null));
  };

  // The channels and people live in RightPlace's own left sidebar. The in-page
  // rail below is only the fallback where that is not available.
  const typingAs = typingFlag((ctx as unknown as AppletCtx).sdk?.workspaces?.capabilities?.sidebarFeatures);
  const sidebarModel = useMemo(
    () =>
      boot.data ? buildChatSidebarModel({ title: boot.data.name, channels, people, activeChannelId: personId ? null : activeId, activePersonId: personId, query, pictures: rowPictures, typing: typingIn, typingAs, readOnly }) : null,
    [boot.data, channels, people, activeId, personId, query, rowPictures, typingIn, typingAs, readOnly],
  );
  const openRow = (rowId: string) => {
    const target = targetOf(rowId);
    if (target?.kind === "channel") openChannel(target.id);
    else if (target) openPerson(target.id);
  };
  const { hostSidebar } = useSidebarHost({
    ctx: ctx as unknown as AppletCtx,
    model: sidebarModel,
    onAction: (action, host) => {
      if (action.type === "search") setQuery(action.query);
      else if (action.type === "select") openRow(action.id);
      else if (action.type === "sectionAction" && action.id === "newChannel") setModal({});
      else if (action.type === "contextMenu" && action.id) {
        const target = targetOf(action.id);
        const channel = target?.kind === "channel" ? channels.find((c) => c.id === target.id) : undefined;
        if (!channel) return;
        if (readsOnly(ctx)) return;
        host.presentMenu(action.token, [
          { label: "Channel details", onAction: () => setModal({ channel }) },
          ...(channel.id !== "general" ? [{ separator: true }, { label: "Archive channel", danger: true, onAction: () => void archive(channel) }] : []),
        ]);
      }
    },
  });
  // RightPlace answers a moment after the menu is sent. Until then show neither,
  // so the fallback rail does not flash each time the page opens.
  const [waited, setWaited] = useState(!(ctx as unknown as AppletCtx).sdk?.workspaces?.setSidebar);
  const sent = !!sidebarModel;
  useEffect(() => {
    if (!sent || waited) return;
    const timer = window.setTimeout(() => setWaited(true), 1500);
    return () => window.clearTimeout(timer);
  }, [sent, waited]);
  const shown = filterChat(channels, people, query);

  return (
    <PeopleContext.Provider value={here}>
    <FileActionsContext.Provider value={fileActions}>
    <div className="comp-chat">
      {!hostSidebar && (waited || boot.error != null) && (
        <nav className="comp-chat__rail" aria-label="Channels and people">
          <div className="comp-chat__rail-search">
            <SearchInput value={query} placeholder="Search channels, people" onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery("")} />
          </div>
          <div className="comp-chat__rail-list">
            <div className="comp-chat__rail-heading">
              <span>Channels</span>
              {!readOnly && (
                <Button variant="ghost" size="icon-sm" onClick={() => setModal({})} aria-label="Create a channel" title="Create a channel">
                  <Plus />
                </Button>
              )}
            </div>
            {boot.error != null && !boot.data && <div className="comp-chat__empty">The channels could not be loaded: {errorText(boot.error)}</div>}
            {shown.channels.map((c) => (
              <SidebarMenuItem
                key={c.id}
                depth={1}
                active={!personId && c.id === activeId}
                role="button"
                tabIndex={0}
                data-rp-id={c.id}
                data-rp-type="rightplace.chat.channel"
                data-rp-label={`#${c.name}`}
                data-rp-source={ctx.resourceId}
                onClick={() => openChannel(c.id)}
                onKeyDown={(e) => e.key === "Enter" && openChannel(c.id)}
              >
                <Hash size={14} />
                <span className="comp-chat__rail-name">{c.name}</span>
                {c.unread > 0 && c.id !== activeId && <span>{c.unread > 99 ? "99+" : c.unread}</span>}
                {typingIn.has(c.id) && <TypingDots />}
              </SidebarMenuItem>
            ))}
            <div className="comp-chat__rail-heading">
              <span>People</span>
            </div>
            {shown.people.map((p) => (
              <SidebarMenuItem
                key={p.id}
                depth={1}
                active={p.id === personId}
                role="button"
                tabIndex={0}
                data-rp-id={p.id}
                data-rp-type="rightplace.chat.person"
                data-rp-label={p.name}
                data-rp-source={ctx.resourceId}
                onClick={() => openPerson(p.id)}
                onKeyDown={(e) => e.key === "Enter" && openPerson(p.id)}
              >
                {p.kind === "user" ? <User size={14} /> : <Bot size={14} />}
                <span className="comp-chat__rail-name">{personLabel(p)}</span>
              </SidebarMenuItem>
            ))}
          </div>
        </nav>
      )}

      <section className="comp-chat__main">
        {person ? (
          <>
            <div className="comp-chat__bar" style={{ height: "var(--toolbar-height)" }}>
              <span className="comp-chat__bar-title">{personLabel(person)}</span>
              <span className="comp-chat__bar-topic">
                {person.messageCount} {person.messageCount === 1 ? "message" : "messages"}
              </span>
              <span className="comp-chat__bar-spacer" />
              <Button variant="ghost" size="icon" onClick={() => setPersonId(null)} aria-label="Back to the channel" title="Back to the channel">
                <X />
              </Button>
            </div>
            <div className="comp-chat__timeline">
              {theirs.loading && !theirs.data && <div className="comp-chat__empty">Loading messages…</div>}
              {theirs.error != null && !theirs.data && <div className="comp-chat__empty">The messages could not be loaded: {errorText(theirs.error)}</div>}
              {theirs.data?.messages.length === 0 && (
                <div className="comp-chat__empty">{person.isMe ? "You have not written anything yet." : `${person.name} has not written anything yet.`}</div>
              )}
              {theirs.data?.messages.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="comp-chat__result"
                  data-rp-id={m.id}
                  data-rp-type="rightplace.chat.message"
                  data-rp-label={`${m.author.name}: ${m.body.slice(0, 80)}`}
                  data-rp-source={ctx.resourceId}
                  onClick={() => openMessage(m)}
                >
                  <span className="comp-chat__result-meta">
                    #{nameOf(m.channelId)} · {m.parentId ? "in a thread · " : ""}
                    {agoLabel(m.createdAt)}
                  </span>
                  <span className="comp-chat__result-body">{m.body || m.attachments.map((a) => a.name).join(", ")}</span>
                </button>
              ))}
            </div>
          </>
        ) : current ? (
          <>
            <div className="comp-chat__bar" style={{ height: "var(--toolbar-height)" }}>
              <Hash size={14} className="comp-chat__bar-icon" />
              <span className="comp-chat__bar-title">{current.name}</span>
              {current.topic && <span className="comp-chat__bar-topic">{current.topic}</span>}
              <span className="comp-chat__bar-spacer" />
              {!readOnly && (<DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="Channel menu" title="Channel menu">
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setModal({ channel: current })}>Channel details</DropdownMenuItem>
                  {current.id !== "general" && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => void archive(current)}>Archive channel</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>)}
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
              {latest.data && messages.length === 0 && (
                <div className="comp-chat__start">
                  <Hash size={24} />
                  <div className="comp-chat__start-title">{current.name}</div>
                  <div className="comp-chat__start-text">{current.topic || "Nobody has written here yet."}</div>
                </div>
              )}
              {messages.map((m, i) => {
                const prev = messages[i - 1];
                const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
                return (
                  <Fragment key={m.id}>
                    {newDay && <div className="comp-chat__day">{dayLabel(m.createdAt)}</div>}
                    <MessageItem
                      message={m}
                      showHead={newDay || !continues(prev, m)}
                      ctx={ctx}
                      readOnly={readOnly}
                      onOpenLink={onOpenLink}
                      onOpenFile={onOpenFile}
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
              ctx={ctx}
              api={api}
              readOnly={readOnly}
              takesDrops={!threadId}
              placeholder={`Message #${current.name}`}
              draftKey={`channel:${current.id}`}
              {...typingFor(null)}
              onSend={async (body, files, id) => {
                atBottom.current = true;
                await api.postMessage(id, current.id, body, files);
                if (files.length) kick();
                await latest.reload();
              }}
            />
            <TypingLine typers={typers.filter((t) => t.channelId === current.id && t.threadId === null)} />
          </>
        ) : (
          <div className="comp-chat__empty">{boot.data ? "Choose a channel." : ""}</div>
        )}
      </section>

      {threadId && current && !person && (
        <ThreadPanel
          ctx={ctx}
          api={api}
          readOnly={readOnly}
          rootId={threadId}
          channelName={current.name}
          onClose={() => setThreadId(null)}
          onFilesSent={kick}
          typers={typers.filter((t) => t.threadId === threadId)}
          {...typingFor(threadId)}
          onOpenLink={onOpenLink}
          onOpenFile={onOpenFile}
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
          if (modal?.channel) {
            await api.updateChannel(modal.channel.id, name, topic);
            await boot.reload();
            return;
          }
          const made = await api.createChannel(name, topic);
          // The list has to hold the new channel before it can be opened.
          await boot.reload();
          openChannel(made.id);
        }}
      />
      <ImageModal ctx={ctx} image={image} onOpenOutside={(a) => void openOutside(a)} onClose={() => setImageId(null)} />
    </div>
    </FileActionsContext.Provider>
    </PeopleContext.Provider>
  );
}
