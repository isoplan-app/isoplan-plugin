// Which office server a session took its handoff through (#105), so its agent asks the room in that
// office when more than one lets it ask: <claude dir>/isoplan/handoffs/sessions/<session>.json,
// written by /isoplan:take and by the runner's take. The session is named by its bare id or by its id
// with its source: either is the same session.

import fs from "node:fs/promises";
import path from "node:path";
import { bareId } from "@isoplan/protocol/session-id";

const SAFE = /^[\w-]{1,200}$/;
/** Where the session's record is, or null for an id that isn't a plain name. */
const recordPath = (claudeDir: string, session: string) => {
  const id = bareId(session);
  return SAFE.test(id) ? path.join(claudeDir, "isoplan", "handoffs", "sessions", `${id}.json`) : null;
};

export async function recordTakenOffice(claudeDir: string, session: string, server: string): Promise<void> {
  const file = recordPath(claudeDir, session);
  if (!file) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ server }) + "\n");
}

/** The office server the session took its handoff through, or null when none is recorded. */
export async function takenOffice(claudeDir: string, session: string): Promise<string | null> {
  const file = recordPath(claudeDir, session);
  if (!file) return null;
  try {
    const { server } = JSON.parse(await fs.readFile(file, "utf8")) as { server?: unknown };
    return typeof server === "string" ? server : null;
  } catch {
    return null;
  }
}
