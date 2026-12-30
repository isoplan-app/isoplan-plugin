// After an agree, each app says what its own file holds where the two agreed (isoplan-app#490), and again
// each time that changes, until the office says that both have the same lines, or that it is over. The
// session's window may be closed by then: its file is still there.

import fs from "node:fs/promises";
import { inExchange } from "./conflict-keys.js";
import type { ConflictsHere } from "./here.js";
import type { SendToOffice } from "./messages.js";
import type { OpenConflict } from "./open-conflicts.js";

const LOOK_MS = 2000;
/** An office leaves what wasn't settled to the people after a few hours, and can't say so to a closed window. */
const LOOK_FOR_MS = 6 * 60 * 60 * 1000;

/** Says it now, and goes on looking while the conflict is agreed on. Whether the file has the agreed lines now; null when that can't be told. */
export async function sayWhatItHolds(here: Pick<ConflictsHere, "comparisons" | "keys" | "log">, conflict: OpenConflict, session: string, send: SendToOffice, lookMs = LOOK_MS): Promise<boolean | null> {
  const { path, proposed, id } = conflict;
  if (!path || !proposed) return null;
  const changed = async () => {
    const stat = await fs.stat(path).catch(() => null);
    return stat ? `${stat.mtimeMs} ${stat.ctimeMs} ${stat.size}` : "";
  };
  let seen = await changed();
  let said: string | null = null;
  const say = async () => {
    const now = await inExchange(here, { server: conflict.server, session, id }, proposed.exchange).holds(path, proposed.what);
    if (now.result === "cannot-tell") {
      here.log(`conflict ${id}: whether the file has the agreed lines can't be told: ${now.why}`);
      return null;
    }
    // Only what the office doesn't know yet: a message for each save would tell it nothing.
    if (now.holds !== said && send({ type: "conflict-told-shown", v: 1, id, session, revision: conflict.revision, holds: now.holds })) said = now.holds;
    return now.theSame;
  };
  const first = await say();
  // Told again, as after a dropped connection, the newer look goes on, and the older one ends.
  const looking = (conflict.looking = {});
  const until = Date.now() + LOOK_FOR_MS;
  const look = async () => {
    if (conflict.looking !== looking || Date.now() > until) return;
    const now = await changed();
    if (now !== seen) {
      seen = now;
      await say();
    }
    setTimeout(() => void look(), lookMs).unref();
  };
  setTimeout(() => void look(), lookMs).unref();
  return first;
}
