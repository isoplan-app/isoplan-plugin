// The gate of a session whose coding agent isn't Claude Code (isoplan-app#489), for one office, around
// the one that asks whether the office takes the session's repo. An office from before that agent can't
// read a message naming it: it refuses the hello, and the link would try again without end. So nothing
// goes to an office, not even a connection, until it has said on the runner's own link that it takes
// that agent's sessions (runner/sources-offices-take.ts), and nothing goes on after it says otherwise.
//
// The repo is asked about first: an office that doesn't take it isn't one to tell the person about. Nor is
// it told of once the list is too old to say, unless the office ended this computer's pairing
// (pair-again.ts): then the list is only too old because the computer has to be paired.

import type { SessionGate } from "./approved.js";

export interface SourceGateOptions {
  /** Whether the office takes the agent's sessions; null while it hasn't said, on the runner's link as it is now. */
  takes: () => boolean | null;
  /** The office can't be reached on that link, so it hasn't said. */
  isAway: () => boolean;
  /** The session's link is connected. */
  connected: () => boolean;
  /** Whether this computer has to be paired with the office first (pair-again.ts). */
  pairAgain: () => Promise<"pairing" | "office-away" | null>;
}

export function createSourceSessionGate(gate: SessionGate, { takes, isAway, connected, pairAgain }: SourceGateOptions): SessionGate {
  let isOpen = false;
  return {
    async home(candidates) {
      const unpaired = await pairAgain();
      const answer = await gate.home(candidates);
      if (!answer.home) {
        isOpen = false;
        return unpaired === "pairing" && answer.dormancy === "no-list" ? { ...answer, dormancy: "pairing" } : answer;
      }
      if (unpaired) {
        isOpen = false;
        gate.drop();
        return { home: null, dormancy: unpaired };
      }
      const said = takes();
      // The runner's link drops for reasons of its own. The server at the other end of a link that is
      // still connected is the one that took the session's hello.
      isOpen = said === true || (said === null && connected());
      if (isOpen) return answer;
      gate.drop();
      return { home: null, dormancy: said !== null ? "source-not-taken" : isAway() ? "office-away" : "source-not-said" };
    },
    link: () => (isOpen ? gate.link() : null),
    current: () => gate.current(),
    drop: () => gate.drop(),
    notWanted: () => gate.notWanted(),
    mayConnect: async () => (await gate.mayConnect()) && takes() === true,
  };
}
