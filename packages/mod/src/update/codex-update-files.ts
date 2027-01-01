// Where the update checks of Codex's plugin keep when the last one started, and that one is running.

import path from "node:path";

export const codexUpdateRecordPath = (claudeDir: string): string => path.join(claudeDir, "isoplan", "codex-update.json");
export const codexUpdateLockPath = (claudeDir: string): string => path.join(claudeDir, "isoplan", "codex-update.lock");

/**
 * Held in a CODEX_HOME while a check has Codex update the plugin there. A person with several folders for
 * Claude Code has an Isoplan app for each, with a record and a lock of its own, and one Codex.
 */
export const homeLockPath = (home: string): string => path.join(home, ".tmp", "isoplan-update.lock");
