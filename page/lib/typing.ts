// Who is typing where. Only that somebody types and in which channel or thread is
// sent, never a letter of the text. Nothing here is stored: messages come from the
// database alone, and this is the sign of life beside them.

export interface Typing {
  v: 1;
  /** The account that types. */
  who: string;
  /** The channel. */
  c: string;
  /** The first message of the thread, when typing there. */
  t: string | null;
  /** The message just sent: the dots stay until it has arrived. */
  m: string | null;
}

export interface TypingPeer {
  peerId: string;
  state: unknown;
}

/** Somebody who can use this chat, as RightPlace names them. */
export interface TypingPerson {
  accountId: string;
  name: string;
  role: string;
  me: boolean;
}

/** Somebody who types now. */
export interface Typer {
  accountId: string;
  name: string;
  channelId: string;
  threadId: string | null;
  /** The message they have just sent, still on its way. */
  sent: string | null;
}

/** Without a key this long, somebody has stopped typing. */
export const IDLE_MS = 4_000;
/** How long the sender names the message it has sent. */
export const SENT_MS = 2_000;
/** How long the dots wait for that message where it does not arrive. */
export const ARRIVE_MS = 1_500;
const MAX_ID = 64;

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MAX_ID;

/** What another computer sent, or null: anything unexpected is dropped whole. */
export function readTyping(value: unknown): Typing | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { v, who, c, t, m, ...more } = value as Record<string, unknown>;
  if (v !== 1 || Object.keys(more).length > 0 || !isId(who) || !isId(c)) return null;
  if ((t !== null && !isId(t)) || (m !== null && !isId(m))) return null;
  return { v, who, c, t, m };
}

/** This page's own sign. `now` in, one value out; the timers are the caller's clock. */
export function createTypingSender(send: (value: Typing | null) => void, clock: { set(run: () => void, ms: number): unknown; clear(timer: unknown): void }) {
  let shown: Typing | null = null;
  let timer: unknown = null;
  const later = (ms: number) => {
    if (timer !== null) clock.clear(timer);
    timer = clock.set(stop, ms);
  };
  function stop() {
    if (timer !== null) clock.clear(timer);
    timer = null;
    if (shown === null) return;
    shown = null;
    send(null);
  }
  return {
    /** A key changed the text, and there is text. Sends once, not for each key. */
    key(who: string, channelId: string, threadId: string | null) {
      later(IDLE_MS);
      if (shown && shown.m === null && shown.who === who && shown.c === channelId && shown.t === threadId) return;
      shown = { v: 1, who, c: channelId, t: threadId, m: null };
      send(shown);
    },
    /** The message `messageId` is on its way. Nothing when nobody was told of the typing. */
    sent(messageId: string) {
      if (!shown) return;
      shown = { ...shown, m: messageId };
      send(shown);
      later(SENT_MS);
    },
    stop,
  };
}

/** Since when each peer has named the message it sent. */
export type SentSince = Map<string, { m: string; at: number }>;

/**
 * Who types now, each person once per place, in the order they are listed in
 * the chat. `since` is this page's memory between calls. `next` is when a
 * waiting one ends by time alone.
 */
export function typersOf(
  peers: readonly TypingPeer[],
  people: readonly TypingPerson[],
  channels: ReadonlySet<string>,
  arrived: ReadonlySet<string>,
  since: SentSince,
  now: number,
): { typers: Typer[]; next: number | null } {
  const byAccount = new Map(people.map((person) => [person.accountId, person]));
  const found = new Map<string, Typer>();
  const present = new Set<string>();
  let next: number | null = null;
  for (const peer of peers) {
    const typing = readTyping(peer.state);
    const person = typing && byAccount.get(typing.who);
    if (!typing || !person || person.me || person.role === "viewer" || !channels.has(typing.c)) continue;
    if (typing.m) {
      present.add(peer.peerId);
      let sent = since.get(peer.peerId);
      if (sent?.m !== typing.m) since.set(peer.peerId, (sent = { m: typing.m, at: now }));
      const until = sent.at + ARRIVE_MS;
      if (arrived.has(typing.m) || now >= until) continue;
      next = next === null ? until : Math.min(next, until);
    }
    found.set(`${typing.who}\n${typing.c}\n${typing.t ?? ""}`, {
      accountId: person.accountId,
      name: person.name || "Somebody",
      channelId: typing.c,
      threadId: typing.t,
      sent: typing.m,
    });
  }
  for (const id of since.keys()) if (!present.has(id)) since.delete(id);
  const order = new Map(people.map((person, i) => [person.accountId, i]));
  return { typers: [...found.values()].sort((a, b) => (order.get(a.accountId) ?? 0) - (order.get(b.accountId) ?? 0)), next };
}

/** "Jay is typing…", or an empty string. */
export function typingText(typers: readonly Pick<Typer, "accountId" | "name">[]): string {
  const names = [...new Map(typers.map((typer) => [typer.accountId, typer.name])).values()];
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}
