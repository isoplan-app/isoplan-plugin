// Whether another session on this machine works in a working tree (isoplan-app#526), so a take
// there leaves it alone: a handover to yourself taken in the clone the session that handed it over
// carries on in would otherwise move that session's folder onto the handoff's branch. A session is
// live while its lock (wake/lock.ts) names a process that is running and keeps it fresh; the lock
// names the session's folder too. That folder is in the tree when git puts it there: a repo nested
// inside the tree is a tree of its own.

import fs from "node:fs/promises";
import path from "node:path";
import { pathKey } from "../data-layer/git.js";
import { alive, readLock } from "../wake/lock.js";
import type { RunGit } from "./git.js";

/** Whether a live session other than `session` has its folder in the working tree whose top is `top`. */
export async function inUseByAnother(run: RunGit, claudeDir: string, session: string, top: string, freshMs: number, timeoutMs: number, now = Date.now(), isAlive = alive): Promise<boolean> {
  const dir = path.join(claudeDir, "isoplan", "live");
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    const id = /^([\w-]+)\.json$/.exec(name)?.[1];
    if (!id || id === session) continue;
    const lock = await readLock(path.join(dir, name));
    const cwd = lock?.extra.cwd;
    if (!lock?.pid || !isAlive(lock.pid) || now - lock.mtimeMs >= freshMs || typeof cwd !== "string") continue;
    const there = await run(["rev-parse", "--show-toplevel"], { cwd, timeoutMs });
    if (there.code === 0 && pathKey(there.stdout.trim()) === pathKey(top)) return true;
  }
  return false;
}

/**
 * The top of the folder's own repo, when a take in `cwd` should leave it be and work in a worktree
 * beside it: the handover checks that repo out (`repos` says so, or doesn't say), and another live
 * session works in it. Null otherwise.
 */
export async function sharedTree(run: RunGit, claudeDir: string, session: string, cwd: string, repos: readonly { path: string }[] | null | undefined, freshMs: number, timeoutMs: number): Promise<string | null> {
  if (repos && !repos.some((r) => r.path === ".")) return null;
  const top = await run(["rev-parse", "--show-toplevel"], { cwd, timeoutMs });
  if (top.code !== 0) return null;
  const at = top.stdout.trim();
  return (await inUseByAnother(run, claudeDir, session, at, freshMs, timeoutMs)) ? path.resolve(at) : null;
}
