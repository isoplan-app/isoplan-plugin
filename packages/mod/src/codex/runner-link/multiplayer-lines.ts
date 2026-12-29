// What Isoplan's app says down a session's link of multiplayer sessions (multiplayer/lines.ts), taken into
// what is known of the thread. A message's outcome, and what the owner and their agent say, are for the
// agent, which the app gives them itself (runner/multiplayer/); so nothing is done with those here.

import { withCleanNames } from "../../hooks/multiplayer-names.js";
import type { MultiplayerLine } from "../../multiplayer/lines.js";
import type { Thread } from "../thread/thread.js";
import { endedText } from "./ended-text.js";

export function takeMultiplayerLine({ shown }: Pick<Thread, "shown">, came: MultiplayerLine): void {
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
      shown.multiplayer.set(line.server, line.sessions);
      const ended = line.sessions.find((fact) => fact.role === "colleague" && fact.state === "ended" && fact.news);
      if (ended) shown.said = endedText(ended);
      break;
    }
  }
}
