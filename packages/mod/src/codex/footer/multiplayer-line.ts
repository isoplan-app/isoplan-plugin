// The multiplayer session that this one is in, in its footer: with whom, for as long as it is one. A
// colleague's session goes on saying what it is for after the end, and so does a copy of one: Isoplan
// refuses the usual ways of changing the code in all of them (hook-tool/reads-only.ts), and its person
// is told that before they ask for a change.

import type { MultiplayerFact } from "@isoplan/protocol";
import { endedHere } from "../ended-here.js";
import { endedText } from "../runner-link/ended-text.js";
import type { Shown } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { theirs, type Piece } from "./flow.js";
import { NAME_COLUMNS } from "./keys.js";

const NO_CHANGES_TEXT = "your agent is told not to change the code here";
const ENDS_LATER_TEXT = "ends once your office can be reached";
const AWAY_TEXT = "their session is closed or offline now";

const withWhom = (name: string) => `Multiplayer with ${theirs(name, NAME_COLUMNS)}`;

/** The colleague's part of the session, as its office last said; null when none said. */
const colleaguesFact = ({ multiplayer }: Pick<Shown, "multiplayer">): MultiplayerFact | null => [...multiplayer.values()].flat().findLast(({ role }) => role === "colleague") ?? null;

export function multiplayerPieces({ shown }: Pick<Thread, "shown">): Piece[] {
  const { colleagueOf, multiplayer } = shown;
  if (colleagueOf === null) return [];
  const fact = colleaguesFact(shown);
  if (!fact) return [{ text: multiplayer.size ? `Copy of a multiplayer session with ${theirs(colleagueOf, NAME_COLUMNS)} · ${NO_CHANGES_TEXT}` : withWhom(colleagueOf), isMust: true }];
  const what = withWhom(fact.other);
  // The footer says that it ended, and all of this, until the person's next prompt.
  if (shown.said !== null && shown.said === endedText(fact)) return [];
  const stands = endedHere(shown, fact.id);
  if (stands === "held") return [{ text: `${what} · ${ENDS_LATER_TEXT}`, isMust: true }];
  if (fact.state === "ended" || stands === "ended") return [{ text: `${what} has ended · ${NO_CHANGES_TEXT}`, isMust: true }];
  return [{ text: fact.otherAway ? `${what} · ${AWAY_TEXT}` : what, shorter: what, isMust: true }];
}
