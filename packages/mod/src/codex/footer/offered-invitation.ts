// The invitation to a multiplayer session (isoplan-app#530) that a session's footer offers, with a number
// for each thing the person can do with it: the one place that says so, for the footer, which shows the
// numbers, and for the steps that do what a typed one means (join/ for 1, menus/ for 2 and 3).
//
// - It is offered as a handover is (offered-handover.ts), and before one: someone is waiting. Joining happens
//   in the session itself, so only one of the invitation's own repo with nothing asked of it yet can.
// - Remind me later hides it in this session, for as long as this process runs; every session is told of
//   all that wait.

import type { Shown, WaitingInvitation } from "../thread/shown.js";
import { isFresh, isLead, type Thread } from "../thread/thread.js";
import { doingNow } from "./doing-line.js";
import { isHeldUp } from "./held-up.js";

/** What to type for each. They never change place: where one can't be done, its number is left out. */
export const INVITATION_NUMBERS = { join: 1, remindLater: 2, decline: 3 } as const;

/** Until when each is hidden in a session, by its id. */
const hidden = new WeakMap<Shown, Map<string, number>>();

export function hideInvitation({ shown }: Pick<Thread, "shown">, id: string, until: number): void {
  hidden.set(shown, new Map(hidden.get(shown)).set(id, until));
}

/** Those that wait and aren't hidden here, in an office that takes this session. */
export const waitingInvitations = (thread: Thread, now = Date.now()): WaitingInvitation[] =>
  [...thread.shown.invitations.values()].flat().filter((invitation) => !isHeldUp(thread.shown, invitation) && (hidden.get(thread.shown)?.get(invitation.id) ?? 0) <= now);

/** Those this session could join, were its hooks and Isoplan's app there. */
export const joinableInvitations = (thread: Thread, now?: number): WaitingInvitation[] =>
  isLead(thread) && isFresh(thread) && thread.shown.colleagueOf === null ? waitingInvitations(thread, now).filter(({ here }) => here) : [];

/** Null while none is offered. An open list has the numbers to itself, and nothing is offered while something is being done. */
export function offeredInvitation(thread: Thread, now?: number): WaitingInvitation | null {
  const { app, hooks, list } = thread.shown;
  if (thread.readAt === null || app !== "up" || hooks !== "approved" || list || doingNow(thread.shown)) return null;
  return joinableInvitations(thread, now)[0] ?? null;
}
