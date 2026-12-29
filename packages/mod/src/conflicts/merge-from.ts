// Which version of a file git would merge two branches from: the one in their merge base, the newest
// commit both have. Each side knows only its own commits, so one side says which of its commits changed
// the file, as hashes (hashes.ts), and the other finds here what that makes the version.
//
// The newest version both sides have isn't it. After the same commit was picked onto both branches, both
// have a version that is newer than their merge base's, and comparing the two against it said "no
// conflict" where git had one. Comparing them against every version both have is no better: against an old
// one, whatever changed on the main branch since counts as each side's own change, and a change beside any
// of it would touch.
//
// Of the commits that both sides have and that changed the file, take those with none after them. When
// that is one commit, the file in every merge base of the two is as that commit made it, or an older one
// that git, which merges several bases into one first, brings up to it. When it is more than one, git
// would merge the file itself to get a base, and what that gives isn't known here.

import { MAX_CONFLICT_COMMITS, type ConflictCheckMessage } from "@isoplan/protocol";
import { cantTell } from "./cant-tell.js";
import type { FileHistory, Version } from "./file-history.js";
import { commitHash, commitsHash } from "./hashes.js";

type Said = NonNullable<ConflictCheckMessage["history"]>;

/** This side's commits that changed the file, for the other side. */
export function historySaid(history: FileHistory, path: string, secret: string): Said {
  const shas = history.filter((c) => c.changed).map((c) => c.sha);
  const older = shas.slice(MAX_CONFLICT_COMMITS);
  return { commits: shas.slice(0, MAX_CONFLICT_COMMITS).map((sha) => commitHash(secret, sha, path)), ...(older.length && { older: commitsHash(secret, older) }) };
}

/** The version git would merge this side's branch and the other's from; a CantTell when that isn't certain. */
export function versionToMergeFrom(history: FileHistory, path: string, secret: string, theirs: Said): Version {
  const said = new Set(theirs.commits);
  const isTheirs = new Map(history.map((c) => [c.sha, c.changed && said.has(commitHash(secret, c.sha, path))]));
  // Newest first, so by the time a commit is reached it is known whether a shared one came after it.
  const before = new Set<string>();
  const last = [];
  for (const c of history) {
    if (!isTheirs.get(c.sha) && !before.has(c.sha)) continue;
    if (!before.has(c.sha)) last.push(c);
    for (const parent of c.parents) before.add(parent);
  }
  if (!last.length) cantTell("the two branches have no version of the file in common");
  if (last.length > 1) cantTell("the two branches meet in more than one place, with a change to the file in each");
  // Those the other side didn't name one by one must all come before the one found. Any that didn't could be where the two meet.
  if (theirs.older && theirs.older !== commitsHash(secret, history.filter((c) => c.changed && before.has(c.sha) && !isTheirs.get(c.sha)).map((c) => c.sha))) cantTell("the other branch has older changes to the file that aren't in this one");
  return last[0]!.version ?? cantTell("the two branches have no version of the file in common");
}
