// What the person of an owner's Codex session reads as something comes of its multiplayer session: who
// joined, and that their agent reads along; a colleague's message; that it ended; and Isoplan's suggestion
// to bring someone in. The same as in Claude Code (hooks/multiplayer-register.ts, -points.ts), each once.
// Their agent hears of it from Isoplan's app (runner/multiplayer/owner-agent.ts).

import type { MultiplayerFact, MultiplayerPoint } from "@isoplan/protocol";
import { CODEX_WORDS } from "../../agent-words.js";
import { alreadyLine, joinedLine, pointLine, suggestionLine } from "../../hooks/multiplayer-notes.js";
import type { MultiplayerStateLine } from "../../multiplayer/lines.js";
import { endedHere, setEndedHere } from "../ended-here.js";
import { endedText } from "../runner-link/ended-text.js";
import type { Thread } from "../thread/thread.js";
import { invitedStateCame } from "./invitation.js";
import { openHere } from "./open-here.js";
import { tellPerson } from "./tell-person.js";
import { HOW_TO_END_TEXT } from "./words.js";

interface Known {
  points: Map<string, MultiplayerPoint>;
  suggested: Set<string>;
}
const known = new WeakMap<Thread, Known>();
function of(thread: Thread): Known {
  let one = known.get(thread);
  if (!one) known.set(thread, (one = { points: new Map(), suggested: new Set() }));
  return one;
}

const HOW_TO_END = `${HOW_TO_END_TEXT}.`;

/** An office's state was taken in; `before`: what it last said, or undefined when it said nothing before. */
export function ownersStateCame(thread: Thread, { sessions, suggestion }: MultiplayerStateLine, before: readonly MultiplayerFact[] | undefined): void {
  invitedStateCame(thread);
  for (const fact of sessions.filter(({ role }) => role === "owner")) {
    const was = before?.find(({ id }) => id === fact.id);
    const stands = endedHere(thread.shown, fact.id);
    // One its person ended here at once, they were told of; one that waited for the office, only now.
    if (fact.state === "ended" && fact.news && (stands === null || stands === "held")) {
      setEndedHere(thread.shown, fact.id, "ended");
      tellPerson(thread, endedText(fact));
    }
    if (fact.state === "live" && was?.state !== "live" && stands === null) tellPerson(thread, (before || was ? joinedLine : alreadyLine)(fact.other, HOW_TO_END), fact.id);
  }
  const { suggested } = of(thread);
  if (!suggestion || thread.shown.colleagueOf !== null || openHere(thread.shown).length || suggested.has(suggestion.person + suggestion.text)) return;
  suggested.add(suggestion.person + suggestion.text);
  tellPerson(thread, suggestionLine(suggestion, CODEX_WORDS.multiplayerCommand));
}

/** A colleague's message: in the conversation alone, where their agent is started for it in a moment. */
export function ownersPointCame(thread: Thread, point: MultiplayerPoint): void {
  const { points } = of(thread);
  const isNew = !points.has(point.id);
  points.set(point.id, point);
  const role = [...thread.shown.multiplayer.values()].flat().find(({ id }) => id === point.multiplayer)?.role;
  if (isNew && point.state === "sent" && role !== "colleague" && thread.shown.colleagueOf === null) thread.toSay.push(pointLine(point));
}

/** A message as the office last sent it; undefined when it sent none to this process. */
export const ownersPoint = (thread: Thread, id: string): MultiplayerPoint | undefined => of(thread).points.get(id);
