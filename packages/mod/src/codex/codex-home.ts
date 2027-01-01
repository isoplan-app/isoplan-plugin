// Codex's own folder, CODEX_HOME, in one spelling: what Isoplan did in its files is kept by it
// (install/files-record.ts), and the same folder may be written with other slashes, in other case or
// through a link the next time.

import fs from "node:fs";
import path from "node:path";

export function codexHomeOf(env: Record<string, string | undefined>, home: string): string {
  const dir = path.resolve(env.CODEX_HOME || path.join(home, ".codex"));
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return dir;
  }
}
