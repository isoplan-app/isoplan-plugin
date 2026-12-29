// The commits of a checkout's branch that changed a file, and the version each made of it.
//
// Two branches have a merge base git merges them from, and which version of the file is in it follows from
// these commits alone (merge-from.ts). So all of them count, however old: git reads the whole history
// once per checked-out commit, which is kept.
//
// "Changed" is as strict as that takes. A merge counts when any parent of its had another file, even if
// it took the file from one of them as it was. And a history isn't simplified: git leaves out a side branch
// that a merge took nothing from, and that branch can be where the two sides meet.

import type { GitApart } from "./git-apart.js";

export interface Version {
  mode: string;
  /** Git's id for the contents. */
  id: string;
}

/** A commit of the history: one that changed the file, or a merge that didn't, which only holds the others together. */
export interface FileCommit {
  sha: string;
  /** The nearest commits before it that are in this history, one for each parent. */
  parents: string[];
  /** Whether the file isn't what every parent has. */
  changed: boolean;
  /** The file it made; null when it removed the file, or when it didn't change it. */
  version: Version | null;
}

/** Newest first, each commit before its parents. */
export type FileHistory = readonly FileCommit[];

// No setting of the person's changes what these print: `git log` follows a rename, leaves out the first
// commit's files, or checks signatures when it is set to.
const LOG = ["-c", "log.follow=false", "-c", "log.showRoot=true", "-c", "log.showSignature=false", "--literal-pathspecs", "log", "--no-color", "--no-notes", "--full-history", "--topo-order", "--parents", "--diff-merges=separate", "--raw", "-z", "--no-abbrev", "--no-renames", "--format=%x01%H %P"];

export async function fileHistory(git: Pick<GitApart, "ask" | "head">, path: string): Promise<FileHistory> {
  return parsed(await git.ask("read the file's history", [...LOG, git.head, "--", path]));
}

/** What git log printed: a commit once for each parent it differs from, each time with what it made of the file. */
function parsed(printed: string): FileHistory {
  const history: FileCommit[] = [];
  for (const entry of printed.split("\x01")) {
    const [, sha, parents] = /^([0-9a-f]+) ?([0-9a-f ]*)/.exec(entry) ?? [];
    if (!sha) continue;
    let commit = history.at(-1);
    if (commit?.sha !== sha) history.push((commit = { sha, parents: parents!.split(" ").filter(Boolean), changed: false, version: null }));
    const [, mode, id] = /:\d+ (\d+) [0-9a-f]+ ([0-9a-f]+) /.exec(entry) ?? [];
    if (!mode || !id) continue;
    commit.changed = true;
    commit.version = mode === "000000" ? null : { mode, id };
  }
  return history;
}

/** Histories asked before, by the checkout, its commit and the file. The oldest goes when there are too many: a session changes few files. */
export function createFileHistories(most = 50): (git: GitApart, path: string) => Promise<FileHistory> {
  const kept = new Map<string, FileHistory>();
  return async (git, path) => {
    const key = `${git.commonDir}\0${git.head}\0${path}`;
    const history = kept.get(key) ?? (await fileHistory(git, path));
    kept.delete(key);
    kept.set(key, history);
    if (kept.size > most) kept.delete(kept.keys().next().value!);
    return history;
  };
}
