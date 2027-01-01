// People's names as they come into this session (isoplan-app#530): each is made one plain line of a bounded
// length here (multiplayer/names.ts says why), once, as the runner's line comes in.

import type { MultiplayerLine } from "../multiplayer/lines.js";
import { cleanName, onOneLine } from "../multiplayer/names.js";

/** The line with every name in it clean. Why one ended and why a session didn't open are sentences with a name in them. */
export function withCleanNames(line: MultiplayerLine): MultiplayerLine {
  switch (line.type) {
    case "multiplayer-colleague-session":
      return { ...line, owner: cleanName(line.owner) };
    case "multiplayer-state": {
      const { suggestion } = line;
      const sessions = line.sessions.map((s) => ({ ...s, other: cleanName(s.other), ...(s.ended !== undefined && { ended: onOneLine(s.ended) }) }));
      return { ...line, sessions, ...(suggestion && { suggestion: { ...suggestion, person: cleanName(suggestion.person) } }) };
    }
    case "multiplayer-left-behind":
      return { ...line, other: cleanName(line.other) };
    case "multiplayer-point":
      return { ...line, point: { ...line.point, from: cleanName(line.point.from) } };
    case "multiplayer-invitations":
      return { ...line, waiting: line.waiting.map((w) => ({ ...w, from: cleanName(w.from), ...(w.problem !== undefined && { problem: onOneLine(w.problem) }) })) };
    default:
      return line;
  }
}
