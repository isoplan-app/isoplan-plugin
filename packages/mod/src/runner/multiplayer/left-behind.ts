// Tells the person of a Codex session that the one they had open before it is in a multiplayer session,
// which goes on there without them: after /new, /clear or /resume in the same window, and in a /fork of it.
// In Claude Code a session's own hooks module knows that its process went on under another id; in Codex each
// session has its own, so it is known here (left-for-another.ts), a moment after the new one's first prompt.

import type { MultiplayerFact } from "@isoplan/protocol";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import type { DataLayerLine } from "../../lines.js";

export interface LeftBehindOptions<Times> {
  /** The multiplayer sessions a session is in that haven't ended, as last heard, but for those whose person asked to end them. */
  open(session: string): Pick<MultiplayerFact, "role" | "state" | "other">[];
  /** Whom a session's invitation is for that waits here until the office can be reached; null when none does. */
  invitationWaiting(session: string): string | null;
  /** The session whose place this one took in its window; null for none, or while it isn't known. */
  tookPlaceOf(session: string, times: Times): string | null;
  send(session: string, line: DataLayerLine): void;
}

export interface LeftBehind<Times> {
  heard(event: AgentEvent): void;
  /** Now and then, while the session is reported. */
  look(session: string, times: Times): void;
}

export function createLeftBehind<Times>({ open, invitationWaiting, tookPlaceOf, send }: LeftBehindOptions<Times>): LeftBehind<Times> {
  /** The one left that a session's person was told of last. */
  const told = new Map<string, string>();
  function tell(session: string, left: string): void {
    if (told.get(session) === left) return;
    told.set(session, left);
    const one = open(left).find(({ role, state }) => state === "live" || role === "owner");
    const waitsFor = one ? null : invitationWaiting(left);
    if (one) send(session, { type: "multiplayer-left-behind", role: one.role, state: one.state, other: one.other });
    else if (waitsFor !== null) send(session, { type: "multiplayer-left-behind", role: "owner", state: "held", other: waitsFor });
  }
  return {
    heard(event) {
      if (event.event !== "SessionStart" || event.thread !== event.session || event.data.source !== "fork") return;
      const from = event.forkedFrom?.sessions[0];
      // Codex keeps no transcript of a side chat, which is a fork too: the session it is about is still beside it.
      if (from && event.data.transcript_path !== null) tell(event.session, from);
    },
    look(session, times) {
      const left = tookPlaceOf(session, times);
      if (left !== null) tell(session, left);
    },
  };
}
