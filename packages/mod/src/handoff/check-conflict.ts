// Whether a session's change to a file conflicts in git with another branch's, for the note that says
// another agent changed the same file (isoplan-app#490). Claude Code's agent runs these git commands
// itself, from prompts/conflict.md; an agent whose tools do it for it gets the answer from here.
//
// Only a conflict git itself finds is ever reported, and only for lines this side changed: a branch
// far from this one conflicts in the same file for changes that were on the default branch long
// before this session's. So git merges twice: this side's work with their branch, then the default
// branch, as it was where this side's work starts, with their branch. A block that is in both was
// there without this side.
//
// Nothing the person can see changes: not the work tree, the index, the stash list, a branch, nor
// what the repo remembers of its remote. Git only gains objects no ref names, which it clears itself.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isBranchName } from "./branch-name.js";
import { conflictBlocks, shownBlock, type ConflictBlock } from "./conflict-blocks.js";
import type { RunGit } from "./git.js";
import { canMergeTree, MERGE_TREE_SINCE, readMergeTree, type MergeConflict } from "./merge-tree.js";
import { workSoFar, type Git } from "./work-so-far.js";

export interface ConflictToCheck {
  /** The session's folder, which a relative `file` is in. */
  folder: string;
  /** The file, in whichever repo or worktree it is. */
  file: string;
  /** The other branch, as the note names it: on the repo's `origin`. */
  branch: string;
  run: RunGit;
  /** How long the whole check may take. */
  timeoutMs: number;
}

export type ConflictChecked =
  /** The two merge, or what conflicts holds nothing this side changed. */
  | { result: "clean" }
  /** Git couldn't tell. Why is for the log: a conflict nobody verified is never reported. */
  | { result: "unknown"; why: string }
  | {
      result: "conflict";
      /** Where the merge has the file, from its repo's top: their name for it when they renamed it. */
      file: string;
      /** The marked blocks that hold this side's own changes, each with a few lines around it. */
      blocks: string[];
      /** What git says of a conflict that has no blocks, such as a file one side deleted. */
      says: string[];
    };

class CantTell extends Error {}
const cantTell = (why: string): never => {
  throw new CantTell(why);
};

// Conflicts over the file as a whole: whatever this side changed in it is in them.
const WHOLE_FILE = ["CONFLICT (modify/delete)", "CONFLICT (binary)"];
const IN_LINES = "CONFLICT (contents)";

/** Never throws: whatever goes wrong is a check that couldn't tell. */
export async function checkConflict({ folder, file, branch, run, timeoutMs }: ConflictToCheck): Promise<ConflictChecked> {
  if (!isBranchName(branch)) return { result: "unknown", why: `${JSON.stringify(branch.slice(0, 100))} isn't a branch name` };
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "isoplan-conflict-")).catch(() => null);
  if (!temp) return { result: "unknown", why: "there is no temp folder to work in" };
  try {
    return await check(path.resolve(folder, file), branch, run, Date.now() + timeoutMs, temp);
  } catch (err) {
    // A remote's URL in git's own words may hold a password.
    return { result: "unknown", why: (err instanceof Error ? err.message : String(err)).replace(/:\/\/[^/@\s]*@/g, "://") };
  } finally {
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

async function check(at: string, branch: string, run: RunGit, until: number, temp: string): Promise<ConflictChecked> {
  const hooks = path.join(temp, "no-hooks");
  await fs.mkdir(hooks);
  // None of the repo's hooks run, and git starts no file watcher that would outlive the check. An index
  // kept in two parts is written whole here: git puts the shared part in the repo's own .git, whichever
  // index it is told to write.
  const gitAt = (cwd: string): Git => async (args, env) => {
    const left = until - Date.now();
    if (left <= 0) cantTell("the check took too long");
    // Git's own words in English, whatever the computer's language: an agent reads some of them.
    const r = await run(["-c", `core.hooksPath=${hooks}`, "-c", "core.fsmonitor=false", "-c", "core.splitIndex=false", ...args], { cwd, env: { LC_ALL: "C", ...env }, timeoutMs: left });
    return r.timedOut ? cantTell("the check took too long") : r;
  };

  const stat = await fs.stat(at).catch(() => null);
  if (stat?.isDirectory()) cantTell(`${at} is a folder`);
  const near = await nearestFolder(path.dirname(at));
  const version = await gitAt(near)(["version"]);
  if (version.code !== 0) cantTell(`git couldn't be run: ${version.stderr.trim()}`);
  if (!canMergeTree(version.stdout)) cantTell(`${version.stdout.trim()} is too old to check with: it takes ${MERGE_TREE_SINCE.join(".")} or later`);
  const place = await gitAt(near)(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-path", "index", "--show-prefix"]);
  const [top = "", index = "", prefix = ""] = place.stdout.split(/\r?\n/);
  if (place.code !== 0 || !top) cantTell(`${near} isn't in a git checkout`);
  const git = gitAt(top);
  const commitOf = async (rev: string) => (await git(["rev-parse", "--verify", "-q", `${rev}^{commit}`])).stdout.trim() || null;

  const work = await workSoFar({ git, index, copy: path.join(temp, "index") }, prefix + path.relative(near, at).replaceAll(path.sep, "/"), stat !== null);
  if ("why" in work) return cantTell(work.why);
  const { commit: ours, file } = work;
  const { theirs, main } = await theirTip(git, branch, commitOf);

  const base = (await git(["merge-base", ours, theirs])).stdout.trim();
  if (!base) cantTell(`this checkout and ${branch} have no commit in common`);
  // The file as each side may name it: before either renamed it, here, and there.
  const before = named(await renames(git, base, ours), file) ?? file;
  const names = new Set([file, before]);
  if (!(await changed(git, base, theirs, names))) cantTell(`${branch} has no change to ${file} that isn't here already: it may not be pushed yet`);
  const theirName = (await renames(git, base, theirs)).get(before);
  if (theirName) names.add(theirName);

  const found = await conflictsIn(git, ours, theirs, names);
  if (!found.length) return { result: "clean" };

  // Where this side's own work starts. With no default branch known here, everything since the two parted counts as its own.
  const mainTip = main && (await commitOf(`refs/remotes/origin/${main}`));
  const start = mainTip && (await git(["merge-base", ours, mainTip])).stdout.trim();
  if (start && !(await changed(git, start, ours, names))) cantTell(`this side's change to ${file}, if there is one, is already on ${main}, so its lines can't be told from the rest`);
  const without = start ? await conflictsIn(git, start, theirs, new Set([...names, named(await renames(git, start, ours), file) ?? file])) : [];

  const blocks: string[] = [];
  const says: string[] = [];
  const thereAnyway = without.flatMap((c) => c.blocks.map((b) => b.lines));
  for (const conflict of found) {
    if (conflict.blocks.length) {
      for (const block of conflict.blocks) {
        const same = thereAnyway.indexOf(block.lines);
        if (same < 0) blocks.push(shownBlock(block, branch));
        else thereAnyway.splice(same, 1);
      }
    } else if (WHOLE_FILE.includes(conflict.kind) || !without.some((c) => c.kind === conflict.kind && c.paths.join("\0") === conflict.paths.join("\0"))) {
      // Of a file that isn't text git says so, and then again that it conflicts.
      if (conflict.kind === IN_LINES && found.some((c) => c.kind !== IN_LINES && c.paths.includes(conflict.paths[0]!))) continue;
      says.push(conflict.says.replaceAll(ours, "your side").replaceAll(theirs, () => branch));
    }
  }
  if (!blocks.length && !says.length) return { result: "clean" };
  return { result: "conflict", file: found.find((c) => c.blocks.length)?.paths[0] ?? file, blocks, says };
}

/** The nearest folder that is there: a deleted file's own may be gone with it. */
async function nearestFolder(dir: string): Promise<string> {
  const there = await fs.stat(dir).then((s) => s.isDirectory(), () => false);
  return there || path.dirname(dir) === dir ? dir : nearestFolder(path.dirname(dir));
}

/**
 * Their branch's last pushed commit, fetched when it isn't here yet, and the name of the remote's
 * default branch. The fetch keeps to its objects: no remote-tracking branch moves, the clone's record
 * of that default branch isn't made or moved, and FETCH_HEAD, which a `git pull` elsewhere in the repo
 * may be about to read, isn't written.
 */
async function theirTip(git: Git, branch: string, commitOf: (rev: string) => Promise<string | null>): Promise<{ theirs: string; main: string | null }> {
  const ref = `refs/heads/${branch}`;
  const remote = await git(["ls-remote", "--symref", "origin", "HEAD", ref]);
  if (remote.code !== 0) cantTell(`git couldn't ask the remote for ${branch}: ${remote.stderr.trim()}`);
  const lines = remote.stdout.split(/\r?\n/).map((line) => line.split("\t"));
  const main = lines.find(([target, name]) => name === "HEAD" && target!.startsWith("ref: refs/heads/"))?.[0]!.slice("ref: refs/heads/".length) ?? null;
  const theirs = lines.find(([, name]) => name === ref)?.[0] ?? cantTell(`the remote has no branch ${branch}: it may not be pushed yet`);
  if (await commitOf(theirs)) return { theirs, main };
  const fetched = await git(["-c", "remote.origin.followRemoteHEAD=never", "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--refmap=", "--no-recurse-submodules", "--no-auto-maintenance", "origin", ref]);
  if (fetched.code !== 0) cantTell(`git couldn't fetch ${branch}: ${fetched.stderr.trim()}`);
  return (await commitOf(theirs)) ? { theirs, main } : cantTell(`${branch} moved while it was fetched`);
}

/** The files renamed from one commit to another: the new name by the old one. */
async function renames(git: Git, from: string, to: string): Promise<Map<string, string>> {
  const r = await git(["diff-tree", "-r", "-z", "-M", "--diff-filter=R", "--name-status", from, to]);
  if (r.code !== 0) cantTell(`git couldn't compare two commits: ${r.stderr.trim()}`);
  const parts = r.stdout.split("\0");
  const out = new Map<string, string>();
  for (let at = 0; at + 2 < parts.length; at += 3) out.set(parts[at + 1]!, parts[at + 2]!);
  return out;
}

/** What the file now called `file` was called before. */
const named = (renamed: Map<string, string>, file: string) => [...renamed].find(([, now]) => now === file)?.[0];

/** Whether any of `files` differs between two commits. */
async function changed(git: Git, from: string, to: string, files: ReadonlySet<string>): Promise<boolean> {
  const r = await git(["--literal-pathspecs", "diff-tree", "-r", "--name-only", "--no-renames", from, to, "--", ...files]);
  return r.code === 0 ? r.stdout !== "" : cantTell(`git couldn't compare two commits: ${r.stderr.trim()}`);
}

/** The conflicts a merge of two commits has in a file, by any of its `names`, with the marked blocks of each that is in its lines. */
async function conflictsIn(git: Git, ours: string, theirs: string, names: ReadonlySet<string>): Promise<(MergeConflict & { blocks: ConflictBlock[] })[]> {
  // Whatever style the person set for their own merges: a third part, the lines as they were, would be read as a side's.
  const r = await git(["-c", "merge.conflictStyle=merge", "merge-tree", "--write-tree", "-z", ours, theirs]);
  const merged = r.code === 0 || r.code === 1 ? readMergeTree(r.stdout) : null;
  if (!merged) return cantTell(`git couldn't merge the two: ${r.stderr.trim()}`);
  const out: (MergeConflict & { blocks: ConflictBlock[] })[] = [];
  for (const conflict of merged.conflicts.filter((c) => c.paths.some((p) => names.has(p)))) {
    const text = conflict.kind === IN_LINES ? await git(["cat-file", "blob", `${merged.tree}:${conflict.paths[0]}`]) : null;
    out.push({ ...conflict, blocks: text?.code === 0 ? conflictBlocks(text.stdout, ours, theirs) : [] });
  }
  return out;
}
