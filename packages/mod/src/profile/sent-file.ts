// What accounts has accepted from this computer (sent.json), so only what changed is sent again. For
// each day it keeps a digest of what was sent, not the numbers. It counts for one connection only:
// after connecting again, everything is sent again.

import type { Day } from "../usage/types.js";
import { profileFiles } from "./folder.js";
import { NEXT_SECONDS, readTicks, waitOf, type Ticks } from "./wire.js";
import { readWhole, writeWhole } from "./whole-file.js";

export interface Sent {
  connection: string;
  /** The ticks accounts has every day's counts for, or null when it hasn't for any. */
  ticks: Ticks | null;
  /** The wait accounts last asked for, used when it can't be asked. */
  nextSeconds: number;
  /** Each day accepted, with the digest of what was sent. */
  days: Record<Day, string>;
}

export async function readSent(folder: string, connection: string): Promise<Sent> {
  const s = await readWhole(profileFiles(folder).sent);
  if (s?.v !== 1 || s.connection !== connection || !s.days || typeof s.days !== "object") return { connection, ticks: null, nextSeconds: NEXT_SECONDS, days: {} };
  return { connection, ticks: readTicks(s.ticks), nextSeconds: waitOf(s.nextSeconds), days: s.days as Record<Day, string> };
}

export const writeSent = (folder: string, sent: Sent): Promise<void> => writeWhole(profileFiles(folder).sent, { v: 1, ...sent });
