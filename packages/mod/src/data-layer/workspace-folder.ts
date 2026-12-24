// Whether a folder git can't place is a workspace: one the person works in that holds repos, one to
// `workspaceRepos` of them directly in it. The home folder and the folders above it never are
// (~/Projects with dozens of repos is not a piece of work).

import type { Config } from "./config.js";
import { join, pathKey, relativeTo, type MaybePromise, type Stat } from "./git.js";
import type { DirEntry } from "./io.js";

export interface WorkspaceIo {
  /** The person's home folder. */
  home?: string;
  listDir(dir: string): MaybePromise<DirEntry[]>;
  stat(path: string): MaybePromise<Stat | null>;
}

/** Answers for a folder, looked up again once gitCacheSeconds have passed. Keep one for the life of a source. */
export function createWorkspaceCheck(io: WorkspaceIo) {
  const answers = new Map<string, { at: number; is: boolean }>();
  return async (dir: string, now: number, config: Pick<Config, "gitCacheSeconds" | "workspaceRepos">): Promise<boolean> => {
    if (io.home && (pathKey(dir) === pathKey(io.home) || relativeTo(dir, io.home) !== null)) return false;
    const key = pathKey(dir);
    const hit = answers.get(key);
    if (hit && now - hit.at <= config.gitCacheSeconds * 1000) return hit.is;
    const st = await io.stat(dir);
    let repos = 0;
    if (st && st.isDir) for (const e of await io.listDir(dir)) if (e.isDir && (await io.stat(join(dir, `${e.name}/.git`)))) repos++;
    const is = repos >= 1 && repos <= config.workspaceRepos;
    answers.set(key, { at: now, is });
    return is;
  };
}
