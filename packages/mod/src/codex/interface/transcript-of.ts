// Codex's own file of a session, by the session's id: for whoever has no hook that names it, as in a
// subagent's thread, whose hooks name the subagent's.

import fs from "node:fs/promises";
import path from "node:path";

/** Null for one that isn't there, or is compressed or archived, as one that is open never is. */
export async function transcriptOf(codexHome: string, session: string): Promise<string | null> {
  const root = path.join(codexHome, "sessions");
  const names = await fs.readdir(root, { recursive: true }).catch(() => []);
  const name = names.find((each) => each.endsWith(`-${session}.jsonl`));
  return name === undefined ? null : path.join(root, name);
}
