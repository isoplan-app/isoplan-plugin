// What Isoplan's app says down a session's link of multiplayer sessions (multiplayer/lines.ts), taken into
// what is known of the thread. A message's outcome, and what the owner and their agent say, are for the
// agent, which the app gives them itself (runner/multiplayer/); so nothing is done with those here.

import { CODEX_WORDS } from "../../agent-words.js";
import { invitationLeftBehindLine, leftBehindLine } from "../../hooks/multiplayer-notes.js";
import { withCleanNames } from "../../hooks/multiplayer-names.js";
import type { HeldEndedLine } from "../../lines.js";
import type { MultiplayerLine } from "../../multiplayer/lines.js";
import { endedHere, setEndedHere } from "../ended-here.js";
import { ownersPointCame, ownersStateCame } from "../multiplayer/owner-news.js";
import { tellPerson } from "../multiplayer/tell-person.js";
import type { Thread } from "../thread/thread.js";
import { endedText } from "./ended-text.js";

/** The office refused an end that waited here until it could be reached: it goes on. */
export function heldEndRefused(thread: Thread, { multiplayer, text }: Pick<HeldEndedLine, "multiplayer" | "text">): void {
  if (multiplayer !== undefined) setEndedHere(thread.shown, multiplayer, null);
  tellPerson(thread, text);
}

export function takeMultiplayerLine(thread: Thread, came: MultiplayerLine): void {
  const { shown } = thread;
  const line = withCleanNames(came);
  switch (line.type) {
    case "multiplayer-invitations":
      // An office from before a join in an open session has none for Codex.
      shown.invitations.set(line.server, line.joinsFromSession ? line.waiting.map((w) => ({ ...w, server: line.server })) : []);
      break;
    case "multiplayer-colleague-session":
      shown.colleagueOf = line.owner;
      break;
    case "multiplayer-state": {
      const before = shown.multiplayer.get(line.server);
      shown.multiplayer.set(line.server, line.sessions);
      ownersStateCame(thread, line, before);
      const ended = line.sessions.find((fact) => fact.role === "colleague" && fact.state === "ended" && fact.news);
      // Its person ended it here: they were told.
      if (ended && !endedHere(shown, ended.id)) shown.said = endedText(ended);
      break;
    }
    case "multiplayer-point":
      ownersPointCame(thread, line.point);
      break;
    case "multiplayer-left-behind":
      tellPerson(thread, line.state === "held" ? invitationLeftBehindLine(line.other) : leftBehindLine({ ...line, state: line.state }, CODEX_WORDS.multiplayerCommand));
      break;
  }
}
