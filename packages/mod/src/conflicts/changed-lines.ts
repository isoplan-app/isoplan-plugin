// The places where a file differs from earlier versions of it, each with the lines it has there, exactly
// as git finds them when it merges.
//
// Git has more than one way to compare two files, and they can disagree on which of several equal lines
// was changed, and then on whether two changes conflict. A merge uses `histogram`. Git's older strategy,
// `recursive`, which a git before 2.34 merges with, uses `myers`, and so do other programs that merge. Both
// are asked: two changes that stay apart either way are merged cleanly whichever of them does it.
//
// All the versions are compared in one go: git is given two folders that exist only in its temp store,
// with a file for each version in the one, and the file as it is now under each of those names in the other.

import type { ConflictPlace } from "@isoplan/protocol";
import { cantTell } from "./cant-tell.js";
import type { GitApart } from "./git-apart.js";
import { MAX_FILE_BYTES } from "./git-form.js";

/** The ways a merge compares, today's first. */
export const WAYS = ["histogram", "myers"] as const;
export type Way = (typeof WAYS)[number];
/** The changes since a version, each way git finds them, in the file's order. */
export type Changes = Record<Way, ConflictPlace[]>;

// Git's own diff moves a change to where it reads best, and leaves out a file's equal end when it shows no
// lines around a change. A merge does neither, so neither may this: one line is shown, and not used.
// What the person set for how they are shown, or who shows them, doesn't count.
const DIFF = ["-c", "diff.suppressBlankEmpty=false", "diff-tree", "-p", "-U1", "--inter-hunk-context=0", "--no-indent-heuristic", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--text", "--src-prefix=a/", "--dst-prefix=b/"];

/** The changes from each of `versions` to `now`, all of them git's ids for contents. A version whose contents this clone left out has none. */
export async function changesSince(git: GitApart, versions: readonly string[], now: string): Promise<Map<string, Changes>> {
  const each = await here(git, [...new Set(versions)]);
  const found = await changesBetween(git, each.map((id) => [id, now]));
  return new Map(each.map((id, n) => [id, found[n]!]));
}

/** The changes from the first contents of each pair to the second. */
export async function changesBetween(git: Pick<GitApart, "ask">, pairs: readonly (readonly [before: string, after: string])[]): Promise<Changes[]> {
  if (!pairs.length) return [];
  const folder = (side: 0 | 1) => pairs.map((pair, n) => `100644 blob ${pair[side]}\t${n}\n`).join("");
  const [before, after] = (await git.ask("compare the versions of the file", ["mktree", "--batch"], { input: `${folder(0)}\n${folder(1)}` })).trim().split(/\s+/);
  const found = await Promise.all(WAYS.map(async (way) => readDiff(await git.ask("compare the versions of the file", [...DIFF, `--diff-algorithm=${way}`, before!, after!]))));
  return pairs.map((_, n) => Object.fromEntries(WAYS.map((way, w) => [way, found[w]!.get(String(n)) ?? []])) as Changes);
}

/** Those of `versions` whose contents are in this clone, and no longer than a file that is compared. */
async function here(git: GitApart, versions: readonly string[]): Promise<string[]> {
  if (!versions.length) return [];
  const said = await git.ask("look the versions of the file up", ["cat-file", "--batch-check=%(objecttype) %(objectsize)"], { input: versions.map((id) => `${id}\n`).join("") });
  const lines = said.split("\n");
  return versions.filter((_, n) => /^blob \d+$/.test(lines[n] ?? "") && Number(lines[n]!.slice(5)) <= MAX_FILE_BYTES);
}

/** The changes in what `git diff` printed, by file. */
export function readDiff(diff: string): Map<string, ConflictPlace[]> {
  const files = new Map<string, ConflictPlace[]>();
  let changes: ConflictPlace[] = [];
  let at = 0;
  const next = () => {
    const end = diff.indexOf("\n", at);
    const line = diff.slice(at, end < 0 ? diff.length : end);
    at = end < 0 ? diff.length : end + 1;
    return line;
  };
  while (at < diff.length) {
    const line = next();
    const file = /^diff --git a\/(\S+) b\/\1$/.exec(line);
    if (file) files.set(file[1]!, (changes = []));
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    // By their count, not by how they start: a line of the file may look like any of git's own.
    let old = Number(hunk[2] ?? 1);
    let now = Number(hunk[3] ?? 1);
    // The line of the version that comes next. With no lines of it, the hunk names the one before.
    let from = Number(hunk[1]) + (old ? 0 : 1);
    let change: ConflictPlace | null = null;
    let addedLast = false;
    while (old > 0 || now > 0 || diff.startsWith("\\", at)) {
      const sign = diff[at];
      const text = next().slice(1);
      if (sign === "\\") {
        // "No newline at end of file", about the line before it: one that is there now is in `lines` with the line feed that ends it in a diff.
        if (change && addedLast) change.lines = change.lines.slice(0, -1);
        continue;
      }
      if (sign === " ") {
        change = null;
        old--;
        now--;
        from++;
      } else if (sign === "-") {
        if (!change) changes.push((change = { from, count: 0, lines: "" }));
        change.count++;
        old--;
        from++;
      } else if (sign === "+") {
        // Nothing of the version is there, so the place is right after the line before.
        if (!change) changes.push((change = { from: from - 1, count: 0, lines: "" }));
        change.lines += `${text}\n`;
        now--;
      } else cantTell("git compared two versions of the file in a way that can't be read here");
      addedLast = sign === "+";
    }
  }
  return files;
}
