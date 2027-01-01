// Which earlier versions of a file the other side is told the changes against. A message has room for few
// (MAX_CONFLICT_VERSIONS), and the one that counts is where the two branches meet, which isn't known yet:
// most often where this one left the default branch, or a later commit when one was made from the other.

import { MAX_CONFLICT_VERSIONS } from "@isoplan/protocol";
import type { FileHistory } from "./file-history.js";
import type { GitApart } from "./git-apart.js";
import { isFileMode } from "./git-form.js";

/** Git's ids for their contents, the newest first. */
export async function versionsToTell(git: GitApart, history: FileHistory, path: string): Promise<string[]> {
  const all = [...new Set(history.flatMap((c) => (c.version && isFileMode(c.version.mode) ? [c.version.id] : [])))];
  if (all.length <= MAX_CONFLICT_VERSIONS) return all;
  const left = await whereItLeft(git, path);
  const from = left ? all.indexOf(left) : -1;
  if (from < MAX_CONFLICT_VERSIONS) return all.slice(0, MAX_CONFLICT_VERSIONS);
  const own = Math.floor(MAX_CONFLICT_VERSIONS / 2);
  return [...all.slice(0, own), ...all.slice(from, from + MAX_CONFLICT_VERSIONS - own)];
}

/** The file's version where this branch left the remote's default branch, as this clone last heard of it; null when it can't be told. */
async function whereItLeft(git: GitApart, path: string): Promise<string | null> {
  const refs = (await git.git(["for-each-ref", "--format=%(refname)", ...["HEAD", "main", "master"].map((name) => `refs/remotes/*/${name}`)])).stdout.split(/\r?\n/).filter(Boolean);
  const likely = (ref: string) => ["HEAD", "main", "master"].indexOf(ref.split("/").at(-1)!) + (ref.startsWith("refs/remotes/origin/") ? 0 : 3);
  const main = refs.sort((a, b) => likely(a) - likely(b))[0];
  const base = main && (await git.git(["merge-base", git.head, main])).stdout.trim();
  return (base && (await git.git(["rev-parse", "--verify", "-q", `${base}:${path}`])).stdout.trim()) || null;
}
