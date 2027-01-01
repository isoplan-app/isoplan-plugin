// An office can end this computer's pairing at any moment, and says so on the runner's link, which then
// closes. A Claude Code session finds it out on its own link, and pairs the computer again from there. A
// session of another coding agent has no link while the office hasn't said that it takes that agent's
// sessions (source-session-gate.ts), so it asks for the office's list of repos instead: that is refused
// the same way, which gives the person a link to pair the computer. It is asked for as soon as the office
// ended the pairing, since the copy of the list that is still good says nothing of it, and then at the
// pace of a link that waits: once the link has run out that gives a new one, and once the person has used
// it, it shows that the runner's link may open.

import type { Approved, Asked } from "./approved.js";

export interface PairAgainOptions {
  approved: Pick<Approved, "ask">;
  /** The runner's link to the office opens only once this computer is paired with it. */
  isUnpaired: () => boolean;
  /** It is paired again. */
  onPaired: () => void;
  now?: () => number;
}

const POLL_MS = 5000;

/** Whether this computer has to be paired with the office first, or that office can't be reached to do it; null for neither. */
export function createPairAgain({ approved, isUnpaired, onPaired, now = Date.now }: PairAgainOptions): () => Promise<"pairing" | "office-away" | null> {
  let last: Asked | null = null;
  let nextAt = -Infinity;
  return async () => {
    if (!isUnpaired()) {
      last = null;
      nextAt = -Infinity;
      return null;
    }
    if (now() >= nextAt) {
      last = await approved.ask();
      nextAt = now() + POLL_MS;
      if (last === "listed" || last === "too-old") onPaired();
    }
    return last === "pairing" ? "pairing" : last === "unreachable" ? "office-away" : null;
  };
}
