// Waits until Isoplan's app has said which handovers wait for the person, as it does once it has the
// session: for a menu that is to show them, or not to open.

import type { Thread } from "../thread/thread.js";

const LOOK_MS = 50;

/** Whether they are known, once they are, or once they won't be within `ms`. */
export async function noticesCame({ shown }: Pick<Thread, "shown">, ms: number, signal: AbortSignal): Promise<boolean> {
  const mayCome = () => shown.isConnected !== false && (shown.app === "connecting" || shown.app === "up" || shown.app === "down");
  for (const end = Date.now() + ms; shown.waiting === null && mayCome() && !signal.aborted && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  return shown.waiting !== null;
}
