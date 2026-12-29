// Git for looking at one file of a person's repo and leaving the repo as it was (isoplan-app#490). It runs
// after edits, in the background, while the person or their agent may be using git in the same folder.
//
// Everything it writes goes to a temp folder that is gone afterwards: the objects it makes, the file as
// git would store it among them, and the index they are made with. No hook of the repo's runs, git starts
// no file watcher, takes no lock and fetches nothing: a clone may have left out old contents (`--filter`),
// and getting those could ask for a password.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { GitResult, RunGit } from "../handoff/git.js";
import { CantTell, cantTell, type CannotTell } from "./cant-tell.js";

export interface GitApart {
  /** The temp folder, for what a caller writes itself. */
  temp: string;
  /** The checkout's top. */
  top: string;
  /** The repo's own folder, which its worktrees share. */
  commonDir: string;
  /** The checkout's index. */
  index: string;
  /** The commit checked out. */
  head: string;
  /** The file's path from the checkout's top, with forward slashes, spelled as it was given. */
  file: string;
  /** Runs git in the checkout's top; a git that takes too long is a CantTell. */
  git(args: string[], more?: { env?: Record<string, string>; input?: string }): Promise<GitResult>;
  /** What git printed; a CantTell, saying what `couldnt` be done, when it failed. */
  ask(couldnt: string, args: string[], more?: { env?: Record<string, string>; input?: string }): Promise<string>;
  /** What is left of the time, in ms. */
  left(): number;
}

/** Does `work` with git for the file at `at`, an absolute path. Never throws for anything git or the file system does: that is `cannot-tell`. */
export async function withGitApart<T>(at: string, { run, timeoutMs }: { run: RunGit; timeoutMs: number }, work: (git: GitApart) => Promise<T>): Promise<T | CannotTell> {
  const until = Date.now() + timeoutMs;
  let temp: string | null = null;
  try {
    temp = await fs.mkdtemp(path.join(os.tmpdir(), "isoplan-compare-"));
    return await work(await apart(at, temp, run, until));
  } catch (err) {
    // A remote's URL in git's own words may hold a password.
    const why = (err instanceof Error ? err.message : String(err)).replace(/:\/\/[^/@\s]*@/g, "://");
    return { result: "cannot-tell", why: err instanceof CantTell ? why : `something went wrong: ${why}` };
  } finally {
    if (temp) await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

async function apart(at: string, temp: string, run: RunGit, until: number): Promise<GitApart> {
  const objects = path.join(temp, "objects");
  const hooks = path.join(temp, "no-hooks");
  await Promise.all([fs.mkdir(objects), fs.mkdir(hooks)]);
  const left = () => until - Date.now();
  const settings = ["-c", `core.hooksPath=${hooks}`, "-c", "core.fsmonitor=false", "-c", "core.splitIndex=false"];
  const gitIn = (cwd: string, always: Record<string, string>) => async (args: string[], { env, input }: { env?: Record<string, string>; input?: string } = {}) => {
    if (left() <= 0) cantTell("it took too long");
    const r = await run([...settings, ...args], { cwd, env: { LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", ...always, ...env }, input, timeoutMs: left() });
    return r.timedOut ? cantTell("it took too long") : r;
  };

  // A file that is gone may have taken its folders with it, and git can't be run in one of those.
  let folder = path.dirname(at);
  while (!(await fs.stat(folder).catch(() => null))?.isDirectory() && path.dirname(folder) !== folder) folder = path.dirname(folder);
  const place = await gitIn(folder, {})(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--git-path", "index", "--git-path", "objects", "--git-path", "MERGE_HEAD", "--show-prefix", "HEAD^{commit}"]);
  const [top = "", commonDir = "", index = "", theirs = "", merging = "", prefix = "", head = ""] = place.stdout.split(/\r?\n/);
  if (!merging) cantTell(place.code === null ? `git couldn't be run: ${place.stderr.trim()}` : `${folder} isn't in a git checkout`);
  if (place.code !== 0) cantTell("the repo has no commit yet");
  // The commit that ends a merge has a second parent, so git will go by another version than by today's history.
  if (await fs.stat(merging).then(() => true, () => false)) cantTell("a merge in this checkout isn't finished");

  const git = gitIn(top, { GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: asListed(theirs) });
  return {
    temp,
    top,
    commonDir,
    index,
    head,
    file: prefix + path.relative(folder, at).split(path.sep).join("/"),
    git,
    left,
    async ask(couldnt, args, more) {
      const r = await git(args, more);
      return r.code === 0 ? r.stdout : cantTell(`git couldn't ${couldnt}: ${r.stderr.trim()}`);
    },
  };
}

/** A folder as git reads it in a list of them: in quotes when it holds what divides the list, or a quote. */
const asListed = (folder: string) => (folder.includes(path.delimiter) || folder.startsWith('"') ? `"${folder.replace(/[\\"]/g, "\\$&")}"` : folder);
