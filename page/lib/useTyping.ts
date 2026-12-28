import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatCtx } from "./api.js";
import { createTypingSender, typersOf, type SentSince, type Typer, type Typing, type TypingPeer, type TypingPerson } from "./typing.js";

type Stream = NonNullable<Awaited<ReturnType<NonNullable<NonNullable<ChatCtx["sdk"]>["ephemeral"]>["open"]>>>;
const STREAM = "typing";
/** A closed or refused stream is asked for again after this long. */
const AGAIN_MS = 30_000;

/** Whether this view is on screen: a tab behind another one neither sends nor listens. */
function useShown(ctx: ChatCtx): boolean {
  const activity = ctx.viewActivity;
  const read = useCallback(() => document.visibilityState === "visible" && activity?.getSnapshot() !== "hidden", [activity]);
  const [shown, setShown] = useState(read);
  useEffect(() => {
    const update = () => setShown(read());
    update();
    document.addEventListener("visibilitychange", update);
    const stop = activity?.subscribe(update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      stop?.();
    };
  }, [activity, read]);
  return shown;
}

/**
 * Who types in this chat, and this page's own sign. Works only where RightPlace
 * carries live values for a chat; everywhere else nobody types and nothing fails.
 */
export function useTyping(ctx: ChatCtx, input: { people: readonly TypingPerson[]; channels: readonly { id: string }[]; arrived: ReadonlySet<string>; readOnly: boolean }) {
  const { people, channels, arrived, readOnly } = input;
  const shown = useShown(ctx);
  const [peers, setPeers] = useState<readonly TypingPeer[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const stream = useRef<Stream | null>(null);
  const since = useRef<SentSince>(new Map());
  const sender = useMemo(
    () =>
      createTypingSender(
        // Too soon, too many or not connected: the next sign is another chance.
        (value) => void stream.current?.set(value).catch(() => {}),
        { set: (run, ms) => window.setTimeout(run, ms), clear: (timer) => window.clearTimeout(timer as number) },
      ),
    [],
  );

  useEffect(() => {
    const live = ctx.sdk?.ephemeral;
    if (!live || !shown) return;
    let alive = true;
    let timer: number | undefined;
    const open = () => {
      live.open<Typing>(STREAM).then(
        (opened) => {
          if (!alive) return void opened.close();
          stream.current = opened;
          // A snapshot without a connection has no peers, so the dots go by themselves.
          opened.subscribe((snapshot) => {
            if (!alive) return;
            setNow(Date.now());
            setPeers(snapshot.status === "ready" ? snapshot.peers : []);
          });
        },
        () => {
          // Not allowed, or four windows show this chat already.
          if (alive) timer = window.setTimeout(open, AGAIN_MS);
        },
      );
    };
    open();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      sender.stop();
      void stream.current?.close();
      stream.current = null;
      setPeers([]);
    };
  }, [ctx, shown, sender]);

  const known = useMemo(() => new Set(channels.map((channel) => channel.id)), [channels]);
  const { typers, next } = useMemo(() => typersOf(peers, people, known, arrived, since.current, now), [peers, people, known, arrived, now]);
  useEffect(() => {
    if (next === null) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()) + 10);
    return () => window.clearTimeout(timer);
  }, [next]);

  const me = people.find((person) => person.me)?.accountId ?? null;
  const onKey = useCallback(
    (channelId: string, threadId: string | null) => {
      if (me && !readOnly) sender.key(me, channelId, threadId);
    },
    [me, readOnly, sender],
  );
  return { typers: typers as readonly Typer[], onKey, onSent: sender.sent, onStop: sender.stop };
}
