// The handover a session's footer offers, with a number for each thing the person can do with it: the one
// place that says so, for the footer, which shows the numbers, and for the step that does what a typed one
// means (take/). A number typed while nothing is offered is the person's own and goes to the model.
//
// It is offered only while a number would do something: in a session nothing was asked of yet, in the
// handover's own repo, with Isoplan's app there, and with Isoplan's hooks known to run, as a number comes
// through one of them.

import type { WaitingHandover } from "../../band/handover-rows.js";
import { waitingHandovers } from "../thread/shown.js";
import { isFresh, isLead, type Thread } from "../thread/thread.js";

/** What to type for each. They never change place: where one can't be done, its number is left out. */
export const HANDOVER_NUMBERS = { take: 1, remindLater: 2, reject: 3 } as const;

export interface OfferedHandover {
  handover: WaitingHandover;
  canRemindLater: boolean;
  canReject: boolean;
}

/** The handovers this session could take, were its hooks and Isoplan's app there. */
export const takeableHandovers = (thread: Thread): WaitingHandover[] => (isLead(thread) && isFresh(thread) ? waitingHandovers(thread.shown).filter((handover) => handover.here) : []);

/** Null while none is offered. An open list has the numbers to itself, and nothing is offered while something is being done. */
export function offeredHandover(thread: Thread): OfferedHandover | null {
  const { app, hooks, list, doing, remindChoices } = thread.shown;
  if (app !== "up" || hooks !== "approved" || list || doing) return null;
  const [handover] = takeableHandovers(thread);
  if (!handover) return null;
  return { handover, canRemindLater: !!handover.id && remindChoices.length > 0, canReject: !!handover.id && !!handover.rejectable };
}
