import { Bot } from "lucide-react";
import type { ChatCtx, Person } from "../lib/api.js";
import { PersonAvatar } from "../lib/people.js";

/** A person with their RightPlace picture, or an agent. */
export function Avatar({ ctx, person }: { ctx: ChatCtx; person: Person }) {
  if (person.kind === "user") return <PersonAvatar ctx={ctx} person={{ accountId: person.id, name: person.name }} size={32} className="comp-chat__avatar" />;
  return (
    <div className="comp-chat__avatar comp-chat__avatar--agent" aria-hidden="true">
      <Bot size={16} />
    </div>
  );
}
