// The sessions a person drove from the floor on this computer, by the day each was started
// (driven-sessions.json). Such a session runs `claude -p`, so its transcript looks like a script's
// run; the Isoplan app's process registry lists it only while it is held, and one that came and went
// between two counts would be missed. The counter reads this record too (usage/claude/whose-session.ts).
// The ids stay on this computer.

import { daysBefore, isDay, localDay } from "../usage/day.js";
import type { Day } from "../usage/types.js";
import { countingStopped } from "./counting.js";
import { profileFiles } from "./folder.js";
import { changing, readWhole, writeWhole } from "./whole-file.js";

/** A count marks the sessions it finds here for good, so an older one has been counted, or its transcript is gone. */
const KEPT_DAYS = 90;

/** Session id (without `claude-code:`) to the day it was started. */
export async function readDrivenSessions(folder: string): Promise<Record<string, Day>> {
  const file = await readWhole(profileFiles(folder).drivenSessions);
  const sessions = file?.v === 1 && file.sessions && typeof file.sessions === "object" ? file.sessions : {};
  return Object.fromEntries(Object.entries(sessions).filter((e): e is [string, Day] => typeof e[1] === "string" && isDay(e[1])));
}

/** Records a session as its person starts it. Never rejects: a count must not get in a session's way. */
export async function recordDrivenSession(folder: string, session: string, now = new Date()): Promise<void> {
  const file = profileFiles(folder).drivenSessions;
  await changing(file, async () => {
    if (await countingStopped(folder)) return;
    const oldest = daysBefore(localDay(now), KEPT_DAYS);
    const kept = Object.entries(await readDrivenSessions(folder)).filter(([, day]) => day >= oldest);
    await writeWhole(file, { v: 1, sessions: { ...Object.fromEntries(kept), [session.replace(/^claude-code:/, "")]: localDay(now) } });
  }).catch(() => {});
}
