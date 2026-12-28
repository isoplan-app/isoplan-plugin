// Where Codex keeps its sessions (isoplan-app#531): `sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl` under its
// own folder, moved as they are to a flat `archived_sessions/` when the person archives one. A file nobody touched for a
// week may be compressed to `.jsonl.zst`, and goes back to plain when its session is resumed. A thread that was
// reverted has a second file, `…-<thread id>_<rollout id>.jsonl`.

import fs from "node:fs/promises";
import path from "node:path";
import { localDay } from "../day.js";
import type { Day } from "../types.js";

export interface SessionFile {
  /** Its name without the ending: the same wherever the file is moved and however it is kept. */
  name: string;
  path: string;
  compressed: boolean;
  /**
   * What says the file is as it was when it was last read. Codex keeps the modified time when it rewrites or compresses
   * a file, so the time alone doesn't.
   */
  stamp: string;
  /** The day it was last written. */
  written: Day;
}

const FILE = /^(rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-[0-9a-f-]{36}(?:_[0-9a-f-]{36})?)\.jsonl(\.zst)?$/i;

/** Codex's own folder: CODEX_HOME, or `.codex` in the person's home folder. */
export const codexHomeOf = (env: Record<string, string | undefined>, home: string): string => path.resolve(env.CODEX_HOME || path.join(home, ".codex"));

/** Every session file under `codexHome`, each session once: plain before compressed, as Codex reads them. */
export async function sessionFiles(codexHome: string): Promise<SessionFile[]> {
  const found = new Map<string, SessionFile>();
  for (const folder of ["sessions", "archived_sessions"]) {
    const root = path.join(codexHome, folder);
    for (const relative of await namesIn(root)) {
      const match = FILE.exec(path.basename(relative));
      if (!match) continue;
      const file = path.join(root, relative);
      const compressed = Boolean(match[2]);
      const kept = found.get(match[1]!);
      if (kept && (!kept.compressed || compressed)) continue;
      // Gone between the listing and now: moved or compressed, and found on the next pass.
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      found.set(match[1]!, { name: match[1]!, path: file, compressed, stamp: [compressed ? "zst" : "plain", stat.size, stat.mtimeMs, stat.ctimeMs].join(":"), written: localDay(stat.mtimeMs) });
    }
  }
  return [...found.values()];
}

async function namesIn(root: string): Promise<string[]> {
  try {
    return await fs.readdir(root, { recursive: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}
