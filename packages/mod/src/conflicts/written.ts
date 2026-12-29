// When an agent's edit is in its file (isoplan-app#490). An edit is known as its call is made, which may be
// a while before it is written: its person is asked first, say. What is compared is the file, so it waits
// until the file has changed since the call.

import fs from "node:fs/promises";

export interface WrittenOptions {
  /** How long it is waited for. */
  withinMs: number;
  signal?: AbortSignal;
  pollMs?: number;
  /** How coarse a file system's times may be. A change this shortly before the call counts as the edit, once as long has passed. */
  grainMs?: number;
}

/** True once the file at `file` has changed since `at`, in ms, or is gone; false when it didn't in time, or `signal` said to stop. */
export async function written(file: string, at: number, { withinMs, signal, pollMs = 100, grainMs = 2000 }: WrittenOptions): Promise<boolean> {
  const from = Date.now();
  for (;;) {
    const stat = await fs.stat(file).catch(() => null);
    if (signal?.aborted) return false;
    if (!stat) return true;
    // A file moved or copied into its place may keep an older time of its own, but not its change time.
    const changed = Math.max(stat.mtimeMs, stat.ctimeMs);
    const waited = Date.now() - from;
    if (changed >= at || (changed >= at - grainMs && waited >= grainMs)) return true;
    if (waited >= withinMs) return false;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}
