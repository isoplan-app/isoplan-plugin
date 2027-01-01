// The multiplayer session that this session's person made of it, in its footer, from the invitation until it
// ends: with whom, and where it is, in the words of Claude Code's band (hooks/multiplayer-band.ts). While it
// is live it says that someone else's agent reads along, so it is always there.

import { unanswered } from "../../hooks/multiplayer-state.js";
import { endedHere } from "../ended-here.js";
import { heldInvitation } from "../multiplayer/invitation.js";
import { ownersOpen, type InOffice } from "../multiplayer/open-here.js";
import { isToldOf } from "../multiplayer/tell-person.js";
import type { Shown } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { theirs, type Piece } from "./flow.js";
import { NAME_COLUMNS } from "./keys.js";

const AWAY_TEXT = "their session is closed or offline now";

function stands(shown: Shown, fact: InOffice): string | null {
  if (endedHere(shown, fact.id) === "held") return `${unanswered(fact) ? "the invitation is taken back" : "ends"} once your office can be reached`;
  switch (fact.state) {
    case "writing":
      return "your agent is writing a short brief";
    case "invited":
      return "waiting for them to join";
    case "starting":
      return "opening";
    default:
      return fact.otherAway ? AWAY_TEXT : null;
  }
}

export function ownerPieces(thread: Thread): Piece[] {
  const { shown } = thread;
  if (shown.colleagueOf !== null) return [];
  const waits = heldInvitation(thread);
  const pieces = ownersOpen(shown).flatMap((fact): Piece[] => {
    const what = `Multiplayer with ${theirs(fact.other, NAME_COLUMNS)}`;
    const how = stands(shown, fact);
    // The line beside it says so already, and more.
    if (isToldOf(thread, fact.id) && (fact.state === "invited" || (fact.state === "live" && how === null))) return [];
    // In few words an invitation nobody has answered would say that they are here.
    return [{ text: how === null ? what : `${what} · ${how}`, ...(fact.state === "live" && { shorter: what }), isMust: true }];
  });
  return ownersOpen(shown).length || waits === null ? pieces : [{ text: `Your invitation to ${theirs(waits, NAME_COLUMNS)} waits until your office can be reached`, isMust: true }];
}
