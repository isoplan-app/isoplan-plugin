// The handover a session's footer offers, with a number for each thing the person can do with it: the one
// place that says so, for the footer, which shows the numbers, and for the steps that do what a typed one
// means (take/ for 1, menus/ for 2 and 3). A number typed while nothing is offered is the person's own and
// goes to the model.
//
// It is offered only while a number would do something: in a session nothing was asked of yet, since later
// it may be the person's answer to their agent, in the handover's own repo, with Isoplan's app there, in an
// office that takes Codex sessions and that this computer is paired with, and with Isoplan's hooks known to run, as a number comes through one of
// them. And only where the footer has been read: a person with a footer of their own was offered no number.

import type { WaitingHandover } from "../../band/handover-rows.js";
import { waitingHandovers, type Shown } from "../thread/shown.js";
import { isFresh, isLead, type Thread } from "../thread/thread.js";

/** What to type for each. They never change place: where one can't be done, its number is left out. */
export const HANDOVER_NUMBERS = { take: 1, remindLater: 2, reject: 3 } as const;

export interface OfferedHandover {
  handover: WaitingHandover;
  canRemindLater: boolean;
  canReject: boolean;
}

/** The handovers for this session's repo, while nothing was asked of it yet. */
const handoversHere = (thread: Thread): WaitingHandover[] => (isLead(thread) && isFresh(thread) ? waitingHandovers(thread.shown).filter((handover) => handover.here) : []);
// Nothing of a Codex session is sent to an office from before them, nor to one that ended this computer's pairing, so there is nothing to do with their handovers here.
const NOTHING_IS_SENT = new Set<string | undefined>(["source-not-taken", "pairing"]);
const isHeldUp = (shown: Shown, { server }: WaitingHandover) => NOTHING_IS_SENT.has(shown.offices.get(server)?.state);

/** Whether this computer must be paired with the handover's office before anything can be done with it, in this session or a new one. */
export const waitsForPairing = (shown: Shown, { server }: WaitingHandover): boolean => shown.offices.get(server)?.state === "pairing";

/** The handovers this session could take, were its hooks and Isoplan's app there. */
export const takeableHandovers = (thread: Thread): WaitingHandover[] => handoversHere(thread).filter((handover) => !isHeldUp(thread.shown, handover));
/** Those it could take once their office is updated, or this computer paired with it. */
export const heldUpHandovers = (thread: Thread): WaitingHandover[] => handoversHere(thread).filter((handover) => isHeldUp(thread.shown, handover));

/** Null while none is offered. An open list has the numbers to itself, and nothing is offered while something is being done. */
export function offeredHandover(thread: Thread): OfferedHandover | null {
  const { app, hooks, list, doing, remindChoices } = thread.shown;
  if (thread.readAt === null || app !== "up" || hooks !== "approved" || list || doing) return null;
  const [handover] = takeableHandovers(thread);
  if (!handover) return null;
  return { handover, canRemindLater: !!handover.id && remindChoices.length > 0, canReject: !!handover.id && !!handover.rejectable };
}
