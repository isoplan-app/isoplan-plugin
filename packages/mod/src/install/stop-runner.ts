// Stopping the machine's runner from outside it, for an uninstall and for a computer that has just been
// connected (src/connect), and the process helpers that takes.

import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { recordedApp, RUNNER_FRESH_MS, runnerLockPath } from "../runner/start.js";
import { alive, readLock, releaseLock } from "../wake/lock.js";
import { runnerScriptPath } from "./runner-copy.js";
import { normalPath } from "./state.js";

export interface StopOptions {
  isAlive?: (pid: number) => boolean;
  kill?: (pid: number) => void;
  now?: () => number;
  /** A process's command line (`processCommand`); without it, a runner whose lock is stale is left alone. */
  commandOf?: (pid: number) => Promise<string | null>;
  /** How long to wait for it to exit. */
  waitMs?: number;
}

/**
 * Ends the runner its lock names, and waits up to `waitMs` for it to exit; its worker and forks
 * follow its supervisor. One whose lock is stale (not kept fresh, after a sleep, say) is ended only
 * when its pid is alive and its command line runs this folder's copy of the runner, or the desktop
 * app install put in place, since after a
 * reboot the pid may name another process. True when one was ended.
 */
export async function stopOurRunner(claudeDir: string, { isAlive = alive, kill = killTree, now = Date.now, commandOf, waitMs = 0 }: StopOptions = {}): Promise<boolean> {
  const file = runnerLockPath(claudeDir);
  const lock = await readLock(file);
  const pid = lock?.pid;
  if (!lock || !pid || !isAlive(pid)) return false;
  if (now() - lock.mtimeMs >= RUNNER_FRESH_MS) {
    const command = commandOf ? await commandOf(pid) : null;
    // The node runner's copy, or the desktop app's folder when the app is the runner.
    const ours = [runnerScriptPath(claudeDir), (await recordedApp(claudeDir))?.dir].filter((p): p is string => !!p).map((p) => normalPath(p).toLowerCase());
    if (!command || !ours.some((p) => command.replace(/\\/g, "/").toLowerCase().includes(p))) return false;
  }
  try {
    kill(pid);
  } catch {
    // Gone already.
  }
  for (const until = now() + waitMs; isAlive(pid) && now() < until; ) await new Promise((r) => setTimeout(r, 100));
  await releaseLock(file, pid);
  return true;
}

/**
 * Ends `pid` and what it started. On Windows a child outlives its parent, so the whole tree goes
 * at once (taskkill /T, hidden), and no fork keeps the runner's files open; elsewhere the
 * supervisor's worker follows it, as its stdin closes, and ends its forks.
 */
export function killTree(pid: number): void {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else process.kill(pid);
}

/** The command line of process `pid`; null when it can't be read. */
export async function processCommand(pid: number, platform: NodeJS.Platform = process.platform): Promise<string | null> {
  try {
    if (platform === "linux") return (await fs.readFile(`/proc/${pid}/cmdline`, "utf8")).replace(/\0/g, " ").trim() || null;
    const [file, args] =
      platform === "win32"
        ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]]
        : ["ps", ["-o", "command=", "-p", String(pid)]];
    const { stdout } = await promisify(execFile)(file, args, { windowsHide: true, timeout: 15000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}
