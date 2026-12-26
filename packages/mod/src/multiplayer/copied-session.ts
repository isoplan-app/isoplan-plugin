// Whether a session is a copy of a colleague's in a multiplayer session (isoplan-app#530), asked by its
// hooks module before the first call of a tool that could change the code (hooks/multiplayer-copied.ts).
// The runner tells it so too, but only on its next pass over the transcript, which Claude Code starts with
// the copy's first prompt: that turn could have edited the code by then. So this reads what the runner
// would, its record of colleagues' sessions and the transcript, and writes nothing.

import { createReadStream } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { copiedFromIn } from "../data-layer/claude-code.js";
import { createTrunkTranscripts } from "../runner/trunk-transcript.js";
import { colleagueSessionsPath, createColleagueSessions, type ColleagueSessions } from "./colleague-sessions.js";

// Claude Code writes the transcript as the first prompt goes in, so it is there by the turn's first tool call, or a moment later.
const WAIT_MS = 2000;
const TRY_MS = 50;

/** The owner of the work `session` (its bare id) looks at, as the colleague's session it is or was copied from; null for any other. Rejects while the record can't say, so whoever asks tries again. */
export async function ownerInCopy(session: string, claudeDir: string, waitMs = WAIT_MS): Promise<string | null> {
  const colleagues = createColleagueSessions({ file: colleagueSessionsPath(claudeDir), onlyReads: true, log: () => {} });
  await colleagues.load();
  if (!colleagues.isWhole()) throw new Error("the record of colleagues' sessions can't be read now");
  // Almost every computer: none was ever opened here.
  if (!colleagues.any()) return null;
  const known = colleagues.get(session);
  if (known) return known.owner;
  const transcripts = createTrunkTranscripts(path.join(claudeDir, "projects"));
  for (const until = Date.now() + waitMs; ; await new Promise((r) => setTimeout(r, TRY_MS))) {
    const file = await transcripts.transcriptOf(session);
    const found = file === null ? undefined : await originalIn(file, colleagues);
    if (found !== undefined) return found?.owner ?? null;
    if (Date.now() >= until) return null;
  }
}

// The colleague's session that `file` was copied from, null for none; undefined while no reply is in it, since a copy has one from the start.
async function originalIn(file: string, colleagues: Pick<ColleagueSessions, "get">) {
  let hasReply = false;
  const lines = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      hasReply ||= line.includes('"assistant"');
      if (!line.includes('"requestSessionId"') && !line.includes('"forkedFrom"')) continue;
      let ev: Parameters<typeof copiedFromIn>[0] | null;
      try {
        ev = JSON.parse(line);
      } catch {
        continue; // still being written
      }
      for (const id of ev ? copiedFromIn(ev) : []) {
        const original = colleagues.get(id);
        if (original) return original;
      }
    }
  } finally {
    lines.close();
  }
  return hasReply ? null : undefined;
}
