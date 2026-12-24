import { createContext, useContext } from "react";
import { Bot } from "lucide-react";
import type { Person } from "../lib/api.js";
import { avatarColor, initial } from "../lib/format.js";

export interface OwnProfile {
  /** The person at this device, as the author of messages. */
  id: string | null;
  name: string | null;
  /** The profile picture as a data: address. */
  url: string | null;
}
/** The profile RightPlace shows for the signed-in person (`ctx.sdk.avatars.own`). */
export const OwnProfileContext = createContext<OwnProfile>({ id: null, name: null, url: null });

/** My own messages show the name in my profile, whatever they were written under. */
export function useShownName(person: Person): string {
  const own = useContext(OwnProfileContext);
  return person.id === own.id && own.name ? own.name : person.name;
}

export function Avatar({ person }: { person: Person }) {
  const own = useContext(OwnProfileContext);
  const name = useShownName(person);
  if (person.id === own.id && own.url) {
    return <img className="comp-chat__avatar comp-chat__avatar--picture" src={own.url} alt="" />;
  }
  const color = person.kind === "user" ? avatarColor(person.id) : "var(--foreground)";
  return (
    <div className="comp-chat__avatar" style={{ color, background: `color-mix(in oklch, ${color}, transparent 86%)` }} aria-hidden="true">
      {person.kind === "user" ? initial(name) : <Bot size={16} />}
    </div>
  );
}
