// One at a time on the computer: what reads and then writes Isoplan's shared files (the runner's
// copy, wake.json, agents-set-up.json). Two agents' plugins install there, each as its own sessions
// start, and unlocked, an older copy that looked first could write last over a newer runner, or one
// agent's record could take the other's away.

import path from "node:path";
import { alive, releaseLock, takeLock } from "../wake/lock.js";
import { INSTALL_WAIT_MS } from "./uninstall-lock.js";

export const installLockPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "install.lock");

// An install writes for a second at most; one older than this was left by a process whose pid is another's now.
const FRESH_MS = 60000;

/** Runs `change` holding the install's lock, waiting up to `waitMs` for another's; throws when it is still held then. */
export async function underInstallLock<T>(claudeDir: string, change: () => Promise<T>, waitMs = INSTALL_WAIT_MS): Promise<T> {
  const lock = installLockPath(claudeDir);
  for (const until = Date.now() + waitMs; !(await takeLock(lock, process.pid, alive, false, Date.now(), { freshMs: FRESH_MS })); await new Promise((r) => setTimeout(r, 50))) {
    if (Date.now() >= until) throw new Error(`another install is running (${lock})`);
  }
  try {
    return await change();
  } finally {
    await releaseLock(lock, process.pid).catch(() => {});
  }
}
