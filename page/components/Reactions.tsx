// Reactions to a message: RightPlace's own, the same as in Task. A RightPlace that does
// not have them yet gets Chat's: the same marks, and six emoji to give.
import * as RightPlaceUI from "@rightplace/ui";
import { Button, HeaderTooltip } from "@rightplace/ui";
import { Bot, SmilePlus } from "lucide-react";
import { useContext } from "react";
import type { ChatCtx, GivenReaction, Reaction } from "../lib/api.js";
import { agoLabel } from "../lib/format.js";
import { PeopleContext, PersonAvatar, shownName } from "../lib/people.js";

const ui = RightPlaceUI as Partial<Pick<typeof RightPlaceUI, "Reactions" | "ReactButton">>;
/** Chat's own row of emoji closes when the pointer leaves the message; RightPlace's panel closes itself. */
export const closesOnLeave = !ui.ReactButton;
const QUICK = ["👍", "❤️", "😂", "🎉", "👀", "✅"];

type OnReact = (given: GivenReaction, on: boolean) => void;

export interface ReactionsProps {
  ctx: ChatCtx;
  reactions: readonly Reaction[];
  /** Left out: they may only look. */
  onReact?: OnReact;
  /** Their own text is to be changed. */
  onEditText?: () => void;
}

/** What was given so far. Nothing at all when there is none. */
export function Reactions({ ctx, reactions, onReact, onEditText }: ReactionsProps) {
  const people = useContext(PeopleContext);
  if (reactions.length === 0) return null;
  const by = (reaction: Reaction) => reaction.people.map((person) => shownName(people, person)).join(", ");
  if (ui.Reactions) {
    const Shared = ui.Reactions;
    return (
      <Shared
        className="comp-chat__reactions-shared"
        reactions={reactions.map(({ emoji, text, count, mine, at, people: givers }, index) => ({
          emoji,
          text,
          count,
          mine,
          by: by(reactions[index]),
          ago: at === undefined ? undefined : agoLabel(at),
          icon: text === undefined ? undefined : givers[0].id.startsWith("agent:") ? <Bot size={16} aria-hidden /> : <PersonAvatar ctx={ctx} person={{ accountId: givers[0].id, name: givers[0].name }} size={16} />,
        }))}
        onReact={onReact}
        onEditText={onEditText}
      />
    );
  }
  return (
    <div className="comp-chat__reactions">
      {reactions.map((reaction) => {
        const { emoji, text, count, mine, people: givers } = reaction;
        return (
          <button
            key={emoji ?? `text:${givers[0].id}`}
            type="button"
            className={`comp-chat__reaction${mine ? " comp-chat__reaction--mine" : ""}`}
            title={text === undefined ? by(reaction) : `${by(reaction)}: ${text}`}
            aria-pressed={mine}
            aria-label={text === undefined ? `${emoji} ${count}` : `${by(reaction)}: ${text}`}
            // Somebody else's words are not taken over with a click.
            disabled={!onReact || (text !== undefined && !mine)}
            onClick={() => onReact?.(text === undefined ? { emoji: emoji! } : { text }, !mine)}
          >
            {text === undefined ? <>{emoji} <span>{count}</span></> : <span className="comp-chat__reaction-text">{text}</span>}
          </button>
        );
      })}
    </div>
  );
}

export interface ReactButtonProps {
  reactions: readonly Reaction[];
  open: boolean;
  onOpen: (open: boolean) => void;
  onReact: OnReact;
}

/** The button that gives one, for the row of actions on a message. */
export function ReactButton({ reactions, open, onOpen, onReact }: ReactButtonProps) {
  if (ui.ReactButton) {
    const Shared = ui.ReactButton;
    return <Shared reactions={reactions.map(({ emoji, text, count, mine }) => ({ emoji, text, count, mine, by: "" }))} open={open} onOpen={onOpen} onReact={onReact} />;
  }
  const has = (emoji: string) => reactions.some((reaction) => reaction.emoji === emoji && reaction.mine);
  return (
    <>
      <HeaderTooltip label="Add reaction" placement="above">
        <Button variant="ghost" size="icon" aria-label="Add reaction" aria-expanded={open} onClick={() => onOpen(!open)}>
          <SmilePlus />
        </Button>
      </HeaderTooltip>
      {open &&
        QUICK.map((emoji) => (
          <Button
            key={emoji}
            variant="ghost"
            size="icon"
            aria-label={`React with ${emoji}`}
            aria-pressed={has(emoji)}
            onClick={() => {
              onOpen(false);
              onReact({ emoji }, !has(emoji));
            }}
          >
            {emoji}
          </Button>
        ))}
    </>
  );
}
