// The commit that holds what a checkout has now, its uncommitted work too: HEAD when nothing is
// uncommitted, else one `git stash create` makes, which is on no branch and in no stash list.
//
// Everything runs on a copy of the index. On the real one `git stash create` writes the file times
// it looked up, under the lock another git command of the person's may want, and it leaves out a file
// that was never added, which here can be the very file asked about.

import fs from "node:fs/promises";
import type { GitResult } from "./git.js";

export type Git = (args: string[], env?: Record<string, string>) => Promise<GitResult>;

export interface Checkout {
  git: Git;
  /** The checkout's index. */
  index: string;
  /** Where the copy of it goes. */
  copy: string;
}

export interface WorkSoFar {
  commit: string;
  /** The file, spelled as git has it: a path typed in other capitals names the same file on Windows and most Macs. */
  file: string;
}

/** The commit, or in words why there is none. `file` is a path from the checkout's top; `there` is whether it exists now. */
export async function workSoFar({ git, index, copy }: Checkout, file: string, there: boolean): Promise<WorkSoFar | { why: string }> {
  const env = { GIT_INDEX_FILE: copy };
  const head = await git(["rev-parse", "--verify", "-q", "HEAD"]);
  if (head.code !== 0) return { why: "the repo has no commit yet" };
  // A checkout with no index yet has nothing added: its last commit's files are what it holds.
  if (!(await fs.copyFile(index, copy).then(() => true, () => false)) && (await git(["read-tree", "HEAD"], env)).code !== 0) return { why: "git couldn't read the repo's index" };
  const unmerged = await git(["ls-files", "--unmerged"], env);
  if (unmerged.code !== 0) return { why: "git couldn't read the repo's index" };
  if (unmerged.stdout) return { why: "a merge in this checkout still has conflicts to settle" };

  const known = (await git(["ls-files", "-z", "--", `:(top,literal,icase)${file}`], env)).stdout.split("\0");
  const other = known.includes(file) ? undefined : known.find((k) => k.toLowerCase() === file.toLowerCase());
  const spelled = other && (await git(["config", "--type=bool", "--get", "core.ignorecase"])).stdout.trim() === "true" ? other : file;

  // Line endings git would warn about, or refuse with core.safecrlf, don't matter to a commit nobody keeps.
  const add = async (...what: string[]) => git(["-c", "core.safecrlf=false", "add", ...what], env);
  for (const added of [await add("-u", "--", ":/"), ...(there ? [await add("--", `:(top,literal)${spelled}`)] : [])]) {
    if (added.code !== 0) return { why: `git couldn't read the uncommitted work: ${added.stderr.trim()}` };
  }
  const changed = await git(["diff-index", "--cached", "--quiet", "HEAD", "--"], env);
  if (changed.code === 0) return { commit: head.stdout.trim(), file: spelled };
  const made = await git(["stash", "create"], env);
  const commit = made.stdout.trim();
  return made.code === 0 && commit ? { commit, file: spelled } : { why: `git couldn't put the uncommitted work in a commit: ${made.stderr.trim()}` };
}
