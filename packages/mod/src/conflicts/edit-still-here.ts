// Whether what an agent changed in a file is still in its checkout (isoplan-app#490). It may have committed
// that and checked out another branch since, or put it in a stash. Git merges the file as it is now with
// anything then, and conflicts all the same once the change is back or its branch is merged.
//
// Git keeps both itself: every checkout is in the log of HEAD, and a stash is a commit. So it is known too
// when Isoplan's app started after the edit. A change that was thrown away leaves no trace in either: that
// the file has no change of its own any more is for the comparison to see (compare.ts).

import { cantTell } from "./cant-tell.js";
import type { GitApart } from "./git-apart.js";

/** The most moves of HEAD looked back over: a rebase makes one for each commit. */
const MOVES = "1000";

/** A CantTell when the change that `file`, a path from the checkout's top, got at `at`, in ms, may be somewhere else now. */
export async function editStillHere(git: GitApart, file: string, at: number): Promise<void> {
  await Promise.all([sameBranch(git, at), notInAStash(git, file, at)]);
}

async function sameBranch(git: GitApart, at: number): Promise<void> {
  const log = await git.ask("read where the checkout was", ["-c", "log.showSignature=false", "log", "-g", "-n", MOVES, "--date=unix", "--format=%H %gd %gs", "HEAD"]);
  // Newest first: the commit each move led to, when, and the branches when it was to another.
  const moves = log.split("\n").flatMap((line) => {
    const [, sha, seconds, what] = /^([0-9a-f]+) \S*@\{(\d+)\} (.*)$/.exec(line) ?? [];
    const [, from, to] = /^checkout: moving from (\S+) to (\S+)$/.exec(what ?? "") ?? [];
    return sha ? [{ sha, seconds: Number(seconds), from, to }] : [];
  });
  const second = Math.floor(at / 1000);
  const since = moves.filter(({ from, seconds }) => from && seconds >= second);
  // It was made where the first move after it left from. Git has no more than the second, so any in the same one may be that.
  const later = since.findLastIndex(({ seconds }) => seconds > second);
  for (const move of since.slice(Math.max(later, 0))) {
    if (move.from === since[0]!.to) continue;
    // On another branch than it was made on. One made from that branch has its commits, and takes along what wasn't committed.
    const left = moves[moves.indexOf(move) + 1]?.sha;
    if (!left || (await git.git(["merge-base", "--is-ancestor", left, git.head])).code !== 0) cantTell("another branch was checked out since the agent's change");
  }
}

async function notInAStash(git: GitApart, file: string, at: number): Promise<void> {
  const stashes = (await git.ask("list the stashes", ["-c", "log.showSignature=false", "stash", "list", "--format=%H %ct"])).split("\n").map((line) => line.split(" "));
  for (const [sha, seconds] of stashes) {
    if (!sha || Number(seconds) < Math.floor(at / 1000)) continue;
    if ((await git.git(["--literal-pathspecs", "diff", "--quiet", `${sha}^`, sha, "--", file])).code !== 0) cantTell("a stash made since the agent's change has the file in it");
  }
}
