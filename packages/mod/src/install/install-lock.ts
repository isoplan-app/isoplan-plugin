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

// What Windows answers when the lock is made while another process is still deleting it, for a few
// milliseconds. One that goes on for longer than BUSY_MS is a folder that can't be written in.
const BUSY = ["EPERM", "EBUSY", "EACCES"];
const BUSY_MS = 2000;

// The changes this process has asked for, by their lock: the lock tells processes apart, not two
// changes of one, so those take turns here.
const lines = new Map<string, Promise<unknown>>();

/**
 * Runs `change` holding the install's lock, waiting up to `waitMs` for another process's; throws when
 * it is still held then. Two changes of one process run one after the other, so `change` must never
 * wait for another itself.
 */
export function underInstallLock<T>(claudeDir: string, change: () => Promise<T>, waitMs = INSTALL_WAIT_MS): Promise<T> {
  const lock = installLockPath(claudeDir);
  const mine = (lines.get(lock) ?? Promise.resolve()).then(() => holding(lock, change, waitMs));
  const settled: Promise<unknown> = mine.catch(() => {}).then(() => lines.get(lock) === settled && lines.delete(lock));
  lines.set(lock, settled);
  return mine;
}

async function holding<T>(lock: string, change: () => Promise<T>, waitMs: number): Promise<T> {
  let busySince: number | null = null;
  for (const until = Date.now() + waitMs; ; await new Promise((r) => setTimeout(r, 50))) {
    try {
      if (await takeLock(lock, process.pid, alive, false, Date.now(), { freshMs: FRESH_MS })) break;
      busySince = null;
    } catch (err) {
      busySince ??= Date.now();
      if (!BUSY.includes((err as NodeJS.ErrnoException).code ?? "") || Date.now() - busySince >= BUSY_MS) throw err;
    }
    if (Date.now() >= until) throw new Error(`another install is running (${lock})`);
  }
  try {
    return await change();
  } finally {
    await releaseLock(lock, process.pid).catch(() => {});
  }
}
