// The handover a session offers its person with no menu open: the footer says it with a number for each
// thing to do with it, `1` take, `2` remind me later, `3` reject, and the prompt's steps do them. Numbers
// that never change place, so where one can't be done the others keep theirs.
//
// It is offered only while a number does something: in a session nothing was asked of yet, since later `1`
// may be the person's answer to their agent, in the handover's own repo, with Isoplan's app there and its
// hooks known to run.

import type { WaitingHandover } from "../../band/handover-rows.js";
import { waitingHandovers } from "../thread/shown.js";
import { isFresh, isLead, type Thread } from "../thread/thread.js";

export interface OfferedHandover {
  handover: WaitingHandover;
  /** How many wait that this session could take, this one with them. */
  of: number;
  canRemindLater: boolean;
  canReject: boolean;
}

/** The handovers this session could take, were Isoplan's hooks and its app there. */
export const takeableHandovers = (thread: Thread): WaitingHandover[] => (isLead(thread) && isFresh(thread) ? waitingHandovers(thread.shown).filter(({ here }) => here) : []);

/** Null while none is offered. An open list has the numbers to itself, and nothing is offered while something is being done. */
export function offeredHandover(thread: Thread): OfferedHandover | null {
  const { app, hooks, list, doing, remindChoices } = thread.shown;
  if (app !== "up" || hooks !== "approved" || list || doing) return null;
  const takeable = takeableHandovers(thread);
  const [handover] = takeable;
  return handover ? { handover, of: takeable.length, canRemindLater: !!handover.id && remindChoices.length > 0, canReject: !!handover.id && !!handover.rejectable } : null;
}
