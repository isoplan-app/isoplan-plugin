// The one-time introduction of the headless commands (isoplan-app#526): the first session this
// person's Claude Code reports to an office says, in its status line, that /isoplan:handover hands
// work over and /isoplan:settings changes the office's repos and people. Whether it was said is kept
// as a file, `<claude dir>/isoplan/introduced.json`, made with an exclusive create, so of two sessions
// connecting at once only one says it, and none ever does again. Another coding agent's commands are
// typed differently, so its first session to be seen says its own, with a mark of its own
// (`introduced-codex.json`).

import fs from "node:fs/promises";
import path from "node:path";
import type { Source } from "@isoplan/protocol/session-id";

export const introducedPath = (claudeDir: string, source: Source = "claude-code") => path.join(claudeDir, "isoplan", source === "claude-code" ? "introduced.json" : `introduced-${source}.json`);

/** True only for the first call ever made with `file`, which it then marks; false once marked, or when it can't be. */
export async function introduceOnce(file: string, now = Date.now()): Promise<boolean> {
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ at: new Date(now).toISOString() }), { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}
