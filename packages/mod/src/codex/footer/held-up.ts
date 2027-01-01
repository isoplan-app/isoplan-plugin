// The offices nothing of a Codex session is sent to: one from before Codex sessions, and one that ended
// this computer's pairing. So nothing of theirs that waits for the person can be done here.

import type { Shown } from "../thread/shown.js";

const NOTHING_IS_SENT = new Set<string | undefined>(["source-not-taken", "pairing"]);

export const isHeldUp = (shown: Pick<Shown, "offices">, { server }: { server: string }): boolean => NOTHING_IS_SENT.has(shown.offices.get(server)?.state);
