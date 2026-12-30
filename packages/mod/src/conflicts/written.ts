// When an agent's edit is in its file (isoplan-app#490). An edit is known as its call is made, which may be
// a while before it is written: its person is asked first, say. What is compared is the file, so it waits
// until the file has changed since the call.
//
// The time a file's data was written says so, and not the time it changed at all: on Windows, Codex changes
// the permissions of every file in the folder before its first patch (tried), and the old lines were compared.
// A file moved or copied into its place may keep an older time of its own. It is another one than was there
// when the call was heard of, though.

import { statSync, type Stats } from "node:fs";
import fs from "node:fs/promises";

/** What tells a file from another in its place, and from itself with other lines. */
export type FileAsItWas = Pick<Stats, "mtimeMs" | "size" | "ino">;
/** Null when it isn't there, or can't be looked at. */
export function fileAsItIs(file: string): FileAsItWas | null {
  try {
    const { mtimeMs, size, ino } = statSync(file);
    return { mtimeMs, size, ino };
  } catch {
    return null;
  }
}
/** Whether it is the very file it was, unchanged; null: it isn't there. */
export const isTheSame = (now: FileAsItWas | null, then: FileAsItWas | null) => (now && then ? now.mtimeMs === then.mtimeMs && now.size === then.size && now.ino === then.ino : now === then);

export interface WrittenOptions {
  /** How long it is waited for. */
  withinMs: number;
  /** The file as it was when the call was heard of, where it was there (edited-here.ts). */
  asHeard?: FileAsItWas | null;
  signal?: AbortSignal;
  pollMs?: number;
  /** How coarse a file system's times may be. A change this shortly before the call counts as the edit, once as long has passed. */
  grainMs?: number;
}

/** True once the file at `file` has changed since `at`, in ms, or is gone; false when it didn't in time, or `signal` said to stop. */
export async function written(file: string, at: number, { withinMs, asHeard, signal, pollMs = 100, grainMs = 2000 }: WrittenOptions): Promise<boolean> {
  const from = Date.now();
  for (;;) {
    const stat = await fs.stat(file).catch(() => null);
    if (signal?.aborted) return false;
    if (!stat) return true;
    const waited = Date.now() - from;
    if (stat.mtimeMs >= at || (stat.mtimeMs >= at - grainMs && waited >= grainMs) || (asHeard && !isTheSame(stat, asHeard))) return true;
    if (waited >= withinMs) return false;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}
