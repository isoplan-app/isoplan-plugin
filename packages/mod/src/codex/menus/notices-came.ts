// Waits until Isoplan's app has said which handovers and invitations wait for the person, as it does once
// it has the session: for a menu that is to show them, or not to open.

import type { Shown } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";

const LOOK_MS = 50;

/** Whether they are known, once they are, or once they won't be within `ms`. */
export async function noticesCame({ shown }: Pick<Thread, "shown">, ms: number, signal: AbortSignal): Promise<boolean> {
  const mayCome = () => shown.isConnected !== false && (shown.app === "connecting" || shown.app === "up" || shown.app === "down");
  for (const end = Date.now() + ms; shown.waiting === null && mayCome() && !signal.aborted && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  return shown.waiting !== null;
}

// The app looks up which repos the session is in before it tells it of an invitation.
const INVITATIONS_MS = 1000;
/** Those with an office that said nothing of invitations within that: one from before them never does. */
const waitedFor = new WeakSet<Shown>();

/** The same, and then for each office's word of its invitations, a moment longer. */
export async function allNoticesCame({ shown }: Pick<Thread, "shown">, ms: number, signal: AbortSignal): Promise<void> {
  if (!(await noticesCame({ shown }, ms, signal)) || waitedFor.has(shown)) return;
  const came = () => shown.offices.size > 0 && [...shown.offices.keys()].every((server) => shown.invitations.has(server));
  for (const end = Date.now() + INVITATIONS_MS; !came() && !signal.aborted; await new Promise((resolve) => setTimeout(resolve, LOOK_MS))) if (Date.now() >= end) return void waitedFor.add(shown);
}
