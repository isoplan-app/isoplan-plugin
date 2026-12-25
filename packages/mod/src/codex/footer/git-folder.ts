// The branch and the project of the folder a session is in, for a footer that never waits: it is told
// what was last found, and git's own files are read again after it, once that is a few seconds old.

import path from "node:path";
import type { Git } from "../../data-layer/git.js";
import type { FolderInGit } from "./codex-items.js";

const FRESH_MS = 5000;

export function createFolderInGit(git: Git, now: () => number = Date.now): FolderInGit {
  const found = new Map<string, { at: number; is: ReturnType<FolderInGit> }>();
  return (folder) => {
    const last = found.get(folder);
    if (!last || now() - last.at > FRESH_MS) {
      const looking = { at: now(), is: last?.is ?? null };
      found.set(folder, looking);
      void git.resolve(folder, { now: looking.at, maxAgeMs: 0 }).then((where) => (looking.is = where && { branch: where.branch, project: path.basename(where.toplevel) }));
    }
    return found.get(folder)!.is;
  };
}
