// Whether a session on this computer was written to lately, for an Isoplan app with no office (without-office.ts), which
// stays only while one is. Codex's hooks tell of nothing before an office is connected, so its session files are
// looked at as Claude Code's are, but only in a CODEX_HOME whose Codex has opened the plugin. Any other Codex is counted
// here too, but keeps no app running: where Isoplan is Claude Code's alone, only Claude Code's sessions do.

import path from "node:path";
import type { NodeIo } from "../data-layer/io.js";
import { codexHomesOf } from "../usage/codex/homes.js";
import { anySessionSince } from "../usage/codex/session-files.js";
import { anyRoomSince } from "./lifecycle.js";

/** Whether one was written to since `since` (ms). */
export async function sessionWrittenSince(io: Pick<NodeIo, "listDir" | "stat">, claudeDir: string, since: number): Promise<boolean> {
  return (await anyRoomSince(io, path.join(claudeDir, "projects"), since)) || anySessionSince(await codexHomesOf(claudeDir, []), since);
}
