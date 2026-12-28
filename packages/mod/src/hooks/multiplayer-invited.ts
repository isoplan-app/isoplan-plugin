// Prints, for the session's person, who their agent invited (isoplan-app#530): the name the office found
// for what they typed, which its next `multiplayer-state` gives; what they typed, when none comes. An
// invitation that waits on this computer until the office can be reached is said to be on its way then, and
// who was invited only once the office's state shows it, however long that takes. Meanwhile no other is made: a
// session has one at a time, so the office would refuse it.

import type { Host } from "./host.js";
import { goingOn } from "./multiplayer-ending.js";
import { invitationHeldLine, invitedLine } from "./multiplayer-notes.js";

const NAME_WAIT_MS = 5000;

// `held`: the key of one that waits on this computer, `typed` whom it is for, and `lost`: the runner that held it is gone.
let waiting: { wait: { cancel(): void } } | { held: string; typed: string; lost?: true } | null = null;

/** The office took an invitation of `typed`. */
export function invitedTo($: Host, typed: string): void {
  if (sayWhoState($)) return;
  invitedForgotten();
  waiting = { wait: $.clock.after(NAME_WAIT_MS, () => sayInvited($, typed)) };
}

/** An invitation of `typed`, asked for with `key`, waits here until the office can be reached. */
export function invitationHeld($: Host, typed: string, key: string): void {
  invitedForgotten();
  waiting = { held: key, typed };
  $.ui.log(invitationHeldLine(typed));
}

/** Whom the invitation is for that waits here, as its person typed them; null when none does. */
export const heldInvitation = (): string | null => (waiting && "held" in waiting && !waiting.lost ? waiting.typed : null);

/** The runner is gone, and what it held in its memory. An invitation the office took just before may still show in its state. */
export function heldInvitationLost(): void {
  if (waiting && "held" in waiting) waiting.lost = true;
}

/** The office refused the one that was held with `key`: nobody was invited by it. */
export function heldNotInvited(key: string): void {
  if (waiting && "held" in waiting && waiting.held === key) waiting = null;
}

/** The office's state came: it names who was invited. */
export function invitedStateCame($: Host): void {
  if (waiting) sayWhoState($);
}

export function invitedForgotten(): void {
  if (waiting && "wait" in waiting) waiting.wait.cancel();
  waiting = null;
}

// One made on the floor meanwhile isn't this one: its brief is still being written, and an agent's invitation has one.
function sayWhoState($: Host): boolean {
  const fact = goingOn().find((f) => f.role === "owner" && f.state !== "writing");
  // Once they have joined, that is what its person is told (multiplayer-register.ts).
  if (fact) sayInvited($, fact.state === "live" ? undefined : fact.other);
  return !!fact;
}

function sayInvited($: Host, name: string | undefined): void {
  invitedForgotten();
  if (name) $.ui.log(invitedLine(name));
}
