// A colleague's message to the agent of an owner's Codex session, as the office last sent it, and what
// Isoplan's app has done about it since. In memory alone: the words may not stay on the computer (ADR
// 0004), and the office sends each that is still open again on every connection.

import type { MultiplayerPoint } from "@isoplan/protocol";

export interface KnownPoint {
  point: MultiplayerPoint;
  server: string;
  /** The revision that a note holds for the agent, and the one it was last given. */
  held?: number;
  shown?: number;
  /** The agent owes it no outcome any more: it gave one, the message went to its person, or the multiplayer session ended. */
  settled?: true;
  /** An outcome of it waits on this computer until the office can be reached. */
  onItsWay?: true;
  /** That outcome was refused, or the office is back and still has the message without one, since when: it is owed one again after a while. */
  due?: { why: "refused" | "sent-again"; at: number };
  /** How often the agent was reminded of it, and how often it was tried to pass it on to its person. */
  reminded: number;
  passedOn: number;
}
