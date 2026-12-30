// The temp folders of comparisons that never ended (isoplan-app#490): an app that is killed, or updated, while it
// compares two files leaves its folder behind (git-apart.ts), and the file's content is in it.

import fs from "node:fs/promises";
import path from "node:path";
import { TEMP_PREFIX } from "./git-apart.js";

/** Longer than any comparison takes: another app of this computer may be at one. */
const LEFT_MS = 60 * 60 * 1000;

/** Removes them from `tmp`, the system's temp folder. Never throws. */
export async function removeLeftBehind(tmp: string): Promise<void> {
  const names = await fs.readdir(tmp).catch(() => []);
  await Promise.all(
    names.map(async (name) => {
      if (!name.startsWith(TEMP_PREFIX)) return;
      const folder = path.join(tmp, name);
      const made = await fs.stat(folder).catch(() => null);
      if (made && Date.now() - made.mtimeMs > LEFT_MS) await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }),
  );
}

/** Now, and again once what was left just now is old enough: an app that is updated starts again at once. */
export function keepNoneBehind(tmp: string): void {
  void removeLeftBehind(tmp);
  setTimeout(() => void removeLeftBehind(tmp), LEFT_MS + 60_000).unref();
}
