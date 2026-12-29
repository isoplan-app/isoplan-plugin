// Where the update checks of Codex's plugin keep when the last one started, and that one is running.

import path from "node:path";

export const codexUpdateRecordPath = (claudeDir: string): string => path.join(claudeDir, "isoplan", "codex-update.json");
export const codexUpdateLockPath = (claudeDir: string): string => path.join(claudeDir, "isoplan", "codex-update.lock");
