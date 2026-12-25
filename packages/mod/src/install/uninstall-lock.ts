// The lock and the log of an uninstall in the background (uninstall.ts), and waiting for one that is
// running, so an install never puts files in place that the uninstall then takes away.

import path from "node:path";
import { alive, isHeld, readLock } from "../wake/lock.js";

/** The uninstall's lock, which also holds off a retry once one has failed, with the `agent` whose uninstall it was. */
export const uninstallLockPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "uninstall.json");

/** Where an uninstall in the background says what stopped it. */
export const uninstallLogPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "uninstall.log");

/** Whether a background uninstall is running, or holding off after one failed. */
export const isUninstalling = (claudeDir: string) => isHeld(uninstallLockPath(claudeDir));

/** The agent whose failed uninstall holds off a retry now, by a name this version may not know; null when none does. One that names none is of a version that knew Claude Code alone. */
export async function heldOffFor(claudeDir: string): Promise<string | null> {
  const lock = await readLock(uninstallLockPath(claudeDir));
  if (!lock?.until || lock.until <= Date.now()) return null;
  return typeof lock.extra.agent === "string" ? lock.extra.agent : "claude-code";
}

/** How long an install waits for a running background uninstall, and for another install. */
export const INSTALL_WAIT_MS = 15000;

/** True once no background uninstall is running, waiting up to `waitMs`. A failed one's hold-off doesn't count: it isn't running. */
export async function waitForUninstall(claudeDir: string, waitMs: number): Promise<boolean> {
  const file = uninstallLockPath(claudeDir);
  for (const until = Date.now() + waitMs; ; await new Promise((r) => setTimeout(r, 250))) {
    const pid = (await readLock(file))?.pid;
    if (!pid || !alive(pid)) return true;
    if (Date.now() >= until) return false;
  }
}
