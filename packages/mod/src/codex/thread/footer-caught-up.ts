// Codex reads the footer about once a second, so what it shows is up to a second old: "Taking Sam's
// handover…" stood under the line that says why it wasn't taken. An answer to the person waits until the
// footer no longer says that something is being done which is over.

import { doingNow } from "../footer/doing-line.js";
import type { Thread } from "./thread.js";

// Longer than Codex takes between two reads; where it reads no more, nobody waits longer.
const MOST_MS = 1500;
const LOOK_MS = 25;

export async function footerCaughtUp(thread: Pick<Thread, "drawnDoing" | "shown">, signal: AbortSignal, mostMs = MOST_MS): Promise<void> {
  const end = Date.now() + mostMs;
  while (thread.drawnDoing !== null && thread.drawnDoing !== doingNow(thread.shown) && !signal.aborted && Date.now() < end) await new Promise((r) => setTimeout(r, LOOK_MS));
}
