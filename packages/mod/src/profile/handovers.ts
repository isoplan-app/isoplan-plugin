// The handovers this computer sent and took, per day (handovers.json), and since when they are
// recorded. Sessions, commands and the Isoplan app all record here, so a change is made under a lock.
// The ids stay on this computer: only how many a day is ever sent.

import { isDay, localDay } from "../usage/day.js";
import type { Day } from "../usage/types.js";
import { countingStopped } from "./counting.js";
import { profileFiles } from "./folder.js";
import { changing, readWhole, writeWhole } from "./whole-file.js";

export interface HandoversFile {
  v: 1;
  /** The first day handovers were recorded. */
  since: Day;
  /** Handover id to the day it was sent, or taken, on this computer. */
  sent: Record<string, Day>;
  taken: Record<string, Day>;
}

const days = (value: unknown): Record<string, Day> =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter((e): e is [string, Day] => typeof e[1] === "string" && isDay(e[1]))) : {};

export async function readHandovers(folder: string): Promise<HandoversFile | null> {
  const h = await readWhole(profileFiles(folder).handovers);
  return h?.v === 1 && typeof h.since === "string" && isDay(h.since) ? { v: 1, since: h.since, sent: days(h.sent), taken: days(h.taken) } : null;
}

async function change(folder: string, now: Date, edit: (h: HandoversFile) => boolean): Promise<void> {
  const file = profileFiles(folder).handovers;
  await changing(file, async () => {
    if (await countingStopped(folder)) return;
    const kept = await readHandovers(folder);
    const next = kept ?? { v: 1 as const, since: localDay(now), sent: {}, taken: {} };
    if (edit(next) || !kept) await writeWhole(file, next);
  });
}

/** Marks today as the first day handovers are recorded, unless an earlier one is. Never rejects. */
export async function startRecordingHandovers(folder: string, now = new Date()): Promise<void> {
  if (await readHandovers(folder).catch(() => null)) return;
  await change(folder, now, () => false).catch(() => {});
}

/**
 * Records that this computer sent or took a handover, once however often it is told of the same one.
 * Never rejects: a count must not get in the way of a handover.
 */
export async function recordHandover(folder: string, how: "sent" | "taken", id: string, now = new Date()): Promise<void> {
  await change(folder, now, (h) => {
    if (Object.hasOwn(h[how], id)) return false;
    h[how] = { ...h[how], [id]: localDay(now) };
    return true;
  }).catch(() => {});
}

/** How many a day, for the days that have any. */
export function handoversByDay(h: HandoversFile): Map<Day, { sent: number; taken: number }> {
  const by = new Map<Day, { sent: number; taken: number }>();
  for (const how of ["sent", "taken"] as const)
    for (const day of Object.values(h[how])) {
      const n = by.get(day) ?? { sent: 0, taken: 0 };
      n[how]++;
      by.set(day, n);
    }
  return by;
}
