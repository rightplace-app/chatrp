// Who somebody is, as RightPlace shows them: everybody who can use this chat, with their
// profile picture, also before they have written anything. People are told apart by their
// account, never by a name.
import * as RightPlaceUI from "@rightplace/ui";
import { createContext, useContext, useEffect, useState } from "react";
import type { Member, Person } from "./api.js";
import { tinyPicture } from "./picture.js";

// Taken from the whole module: a page that imports a name an older Core UI does not have
// would not load at all there.
const ui = RightPlaceUI as Partial<Pick<typeof RightPlaceUI, "PersonAvatar" | "usePeople">>;

/** Letters, for a RightPlace that has no avatars to give. */
const Letters: typeof RightPlaceUI.PersonAvatar = ({ person, size = 24, className }) => (
  <span
    aria-hidden
    className={className}
    style={{
      display: "inline-flex", flex: "none", alignItems: "center", justifyContent: "center", width: size, height: size,
      borderRadius: Math.min(10, Math.round(size * 0.22)), fontSize: Math.round(size * 0.38), fontWeight: 700, lineHeight: 1,
      background: "color-mix(in srgb, var(--foreground) 10%, transparent)",
    }}
  >
    {(person === "me" ? "" : (person.name ?? "")).trim().charAt(0).toUpperCase() || "?"}
  </span>
);
export const PersonAvatar = ui.PersonAvatar ?? Letters;

export type PeopleHere = RightPlaceUI.People["people"];
const NOBODY: RightPlaceUI.People = { people: [], me: null, known: false };
export const usePeople: typeof RightPlaceUI.usePeople = ui.usePeople ?? (() => NOBODY);

export const PeopleContext = createContext<PeopleHere>([]);

/** What somebody is called now; for whoever left, what they were called when they wrote. */
export function useShownName(person: Person): string {
  return shownName(useContext(PeopleContext), person);
}
export function shownName(people: PeopleHere, person: { id: string; name: string }): string {
  return people.find((one) => one.accountId === person.id)?.name || person.name;
}

/** Everybody who can use the chat, me first, then whoever else wrote in it: agents, and people who left. */
export function membersOf(people: PeopleHere, wrote: Member[]): Member[] {
  const here = people.map((one): Member => {
    const before = wrote.find((m) => m.id === one.accountId);
    return { id: one.accountId, name: one.name || before?.name || "Unnamed", kind: "user", isMe: one.me, messageCount: before?.messageCount ?? 0, lastMessageAt: before?.lastMessageAt ?? null };
  });
  const rest = wrote.filter((m) => !people.some((one) => one.accountId === m.id));
  return [...here.filter((m) => m.isMe), ...here.filter((m) => !m.isMe), ...rest];
}

/** Small copies of the pictures for the rows of RightPlace's left sidebar, by account. */
export function useRowPictures(people: PeopleHere): ReadonlyMap<string, string> {
  const [pictures, setPictures] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    let alive = true;
    void Promise.all(people.map(async (one) => [one.accountId, one.picture ? await tinyPicture(one.picture) : null] as const)).then((all) => {
      if (alive) setPictures(new Map(all.filter((pair): pair is readonly [string, string] => !!pair[1])));
    });
    return () => {
      alive = false;
    };
  }, [people]);
  return pictures;
}
