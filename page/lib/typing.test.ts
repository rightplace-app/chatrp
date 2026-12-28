// node --test --experimental-strip-types page/lib/typing.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { ARRIVE_MS, IDLE_MS, SENT_MS, createTypingSender, readTyping, typersOf, typingText, type SentSince, type Typing } from "./typing.ts";

const value = (over: Record<string, unknown> = {}) => ({ v: 1, who: "jay", c: "general", t: null, m: null, ...over });
const people = [
  { accountId: "me", name: "Ryan", role: "owner", me: true },
  { accountId: "mina", name: "Mina", role: "admin", me: false },
  { accountId: "jay", name: "Jay", role: "editor", me: false },
  { accountId: "eye", name: "Eye", role: "viewer", me: false },
];
const channels = new Set(["general", "plans"]);
const peer = (state: unknown, peerId = "p1") => ({ peerId, state });

test("anything unexpected is dropped whole", () => {
  assert.deepEqual(readTyping(value({ t: "root", m: "msg" })), value({ t: "root", m: "msg" }));
  for (const bad of [null, "x", [], {}, value({ v: 2 }), value({ who: "" }), value({ who: "x".repeat(65) }), value({ c: 1 }), value({ t: "" }), value({ m: 3 }), value({ text: "hello" })]) {
    assert.equal(readTyping(bad), null, JSON.stringify(bad));
  }
});

test("only people of the chat who may write count, each once, and never me", () => {
  const peers = [
    peer(value(), "a"), peer(value(), "b"), peer(value({ who: "mina", c: "plans" }), "c"), peer(value({ who: "me" }), "d"),
    peer(value({ who: "eye" }), "e"), peer(value({ who: "stranger" }), "f"), peer(value({ c: "gone" }), "g"), peer(value({ t: "root" }), "h"),
  ];
  const { typers, next } = typersOf(peers, people, channels, new Set(), new Map(), 0);
  assert.deepEqual(typers.map((t) => [t.accountId, t.channelId, t.threadId]), [["mina", "plans", null], ["jay", "general", null], ["jay", "general", "root"]]);
  assert.equal(next, null);
});

test("the dots stay until the message is there, and not for ever", () => {
  const since: SentSince = new Map();
  const at = (now: number, arrived: string[] = [], m: string | null = "msg") => typersOf([peer(value({ m }))], people, channels, new Set(arrived), since, now);
  assert.equal(at(100).typers.length, 1);
  assert.equal(at(100).next, 100 + ARRIVE_MS);
  assert.equal(at(300, ["msg"]).typers.length, 0);
  assert.equal(at(100 + ARRIVE_MS).typers.length, 0);
  assert.equal(at(5_000, [], null).typers.length, 1, "typing again");
  assert.equal(at(6_000, [], "next").typers.length, 1, "a new message has its own time");
});

test("one value while typing, null when it ends", () => {
  let now = 0;
  let timer: { run: () => void; at: number } | null = null;
  const clock = { set: (run: () => void, ms: number) => (timer = { run, at: now + ms }), clear: () => void (timer = null) };
  const pass = (ms: number) => {
    now += ms;
    if (timer && now >= timer.at) {
      const { run } = timer;
      timer = null;
      run();
    }
  };
  const out: (Typing | null)[] = [];
  const sender = createTypingSender((v) => out.push(v), clock);
  sender.stop();
  sender.sent("nobody was told");
  assert.equal(out.length, 0);
  for (let i = 0; i < 20; i++) {
    sender.key("me", "general", null);
    pass(IDLE_MS - 1);
  }
  assert.equal(out.length, 1);
  sender.key("me", "plans", null);
  assert.equal(out.length, 2);
  sender.sent("msg");
  assert.equal(out.at(-1)?.m, "msg");
  sender.key("me", "plans", null);
  assert.equal(out.at(-1)?.m, null, "typing the next message at once");
  sender.sent("msg2");
  pass(SENT_MS);
  assert.equal(out.at(-1), null);
  sender.key("me", "general", "root");
  pass(IDLE_MS);
  assert.equal(out.at(-1), null);
  assert.equal(out.length, 8);
});

test("the sentence", () => {
  const typer = (name: string) => ({ accountId: name, name });
  assert.equal(typingText([]), "");
  assert.equal(typingText([typer("Jay"), typer("Jay")]), "Jay is typing…");
  assert.equal(typingText([typer("Mina"), typer("Jay")]), "Mina and Jay are typing…");
  assert.equal(typingText([typer("A"), typer("B"), typer("C")]), "Several people are typing…");
});
