// What the numbers under a session's prompt meant to whoever typed one. The footer offers an invitation or
// a handover with the same three (offered-invitation.ts, offered-handover.ts), and Codex reads it about once
// a second: so what is offered can change while a number is typed, and `1` for a handover would join a
// multiplayer session. A number counts for what the footer last drew, once that has stood there long enough
// to be read in place of what it offered before.

import type { Used } from "../prompt/step.js";
import type { Thread } from "../thread/thread.js";
import { offeredHandover } from "./offered-handover.js";
import { offeredInvitation } from "./offered-invitation.js";

const READ_MS = 2000;
export const OFFER_CHANGED_TEXT = "What Isoplan offers under the prompt has just changed. Read it, then type the number again.";

export interface DrawnOffer {
  /** The last thing the footer offered; null while it has offered nothing. */
  what: string | null;
  /** Since when it offers that in place of another (ms): 0 for the first. */
  since: number;
}

export const NOTHING_DRAWN: DrawnOffer = { what: null, since: 0 };

function offered(thread: Thread): string | null {
  const invitation = offeredInvitation(thread);
  const handover = invitation ? null : offeredHandover(thread)?.handover;
  // A handover whose take failed waits on under a new code: it is still the one that was read.
  return invitation ? `invitation ${invitation.id}` : handover ? `handover ${handover.id ?? handover.code}` : null;
}

/** The session's footer is drawn. */
export function offerDrawn(thread: Thread, at = Date.now()): void {
  const now = offered(thread);
  const { what } = thread.drawnOffer;
  if (now !== null && now !== what) thread.drawnOffer = { what: now, since: what === null ? 0 : at };
}

/** What a number typed for what is offered comes to where its person may have read something else: it does nothing. Null where it counts. */
export const offerChanged = (thread: Thread, at = Date.now()): Used | null =>
  offered(thread) === thread.drawnOffer.what && at - thread.drawnOffer.since >= READ_MS ? null : { to: "person", say: OFFER_CHANGED_TEXT };
