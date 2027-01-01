// One update check at a time on the computer, and none soon after another, whichever process makes it:
// a lock for as long as one runs, and a record of when the last one started. Each coding agent's check
// has a lock and a record of its own (update.ts, codex-check.ts), so neither holds the other's up.

import fs from "node:fs/promises";
import { alive, releaseLock, takeLock } from "../wake/lock.js";

/** What a check did, each step as a line for the log; `ran` is false when it was skipped. */
export interface Checked {
  ran: boolean;
  said: string[];
}

export interface OneCheck {
  lock: string;
  /** The record's file: `checkedAt`, and whatever else a check keeps in it. */
  record: string;
  /** Skipped when a check started this recently. */
  gapMs: number;
  /** A lock held for longer than this was left by a check that never ended. */
  staleMs: number;
  now?: () => number;
  isAlive?: (pid: number) => boolean;
}

const readRecord = (file: string) => fs.readFile(file, "utf8").then((text) => JSON.parse(text) as Record<string, unknown>, () => ({}) as Record<string, unknown>);

const isWithin = (gapMs: number, record: Record<string, unknown>, now: number) => typeof record.checkedAt === "number" && now - record.checkedAt < gapMs;

/** Whether no check started within the gap. */
export const isDue = async ({ record, gapMs, now = Date.now }: Pick<OneCheck, "record" | "gapMs" | "now">): Promise<boolean> => !isWithin(gapMs, await readRecord(record), now());

/** Makes `check`, unless another is running or one started within the gap. It gets the record, with what writes it again. */
export async function oneCheck({ lock, record: file, gapMs, staleMs, now = Date.now, isAlive = alive }: OneCheck, check: (record: Record<string, unknown>, write: () => Promise<void>) => Promise<string[]>): Promise<Checked> {
  if (!(await takeLock(lock, process.pid, isAlive, false, now(), { freshMs: staleMs }))) return { ran: false, said: [] };
  try {
    const record = await readRecord(file);
    if (isWithin(gapMs, record, now())) return { ran: false, said: [] };
    const write = () => fs.writeFile(file, JSON.stringify(record) + "\n");
    record.checkedAt = now();
    await write();
    return { ran: true, said: await check(record, write) };
  } finally {
    await releaseLock(lock, process.pid).catch(() => {});
  }
}
