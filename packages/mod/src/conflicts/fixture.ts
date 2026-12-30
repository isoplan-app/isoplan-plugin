// Two people's clones of one repo for the tests, nothing of theirs pushed, and what git itself says of
// merging the two.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { tempRoot } from "../data-layer/fixture.js";
import { createRunGit } from "../handoff/git.js";
import { createComparisons, type Compared, type ComparedInExchange, type Comparisons } from "./compare.js";

/** Git's own settings only: none of the person's who runs the tests. */
export const ENV = { ...process.env, GIT_CONFIG_GLOBAL: path.join(import.meta.dirname, "no-such-file"), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };
export const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
export const run = createRunGit(ENV);
/** The secret of the one exchange that the tests of the comparison itself are in. */
export const EXCHANGE = "3c".repeat(32);
export const comparisons = (o: Partial<Parameters<typeof createComparisons>[0]> = {}): Comparisons & ComparedInExchange => {
  const made = createComparisons({ run, timeoutMs: 60_000, linesMax: 200, ...o });
  return { ...made, ...made.under(EXCHANGE) };
};

export const FILE = "src/cart.ts";
/** Twenty lines, so a change to one is far enough from a change to another for git to keep them apart. */
export const CART = Array.from({ length: 20 }, (_, n) => `line ${n + 1}\n`).join("");

export interface Clone {
  dir: string;
  /** Its src/cart.ts. */
  file: string;
  read(): string;
  write(text: string, file?: string): void;
  /** Writes the file with `from` replaced, which has to be there. */
  change(from: string, to: string): void;
  commit(message?: string): string;
}

export function cloneAt(dir: string): Clone {
  const file = path.join(dir, FILE);
  const clone: Clone = {
    dir,
    file,
    read: () => fs.readFileSync(file, "utf8"),
    write(text, name = FILE) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), text);
    },
    change(from, to) {
      const text = clone.read();
      if (!text.includes(from)) throw new Error(`no ${JSON.stringify(from)} in the file`);
      clone.write(text.replace(from, () => to));
    },
    commit(message = "change") {
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", message);
      return git(dir, "rev-parse", "HEAD");
    },
  };
  return clone;
}

/** Kim's and Sam's clones of a repo with src/cart.ts, each on a branch of their own. `newer` changes main after Sam cloned it and before Kim did. */
export function twoClones({ files = {}, newer, init = [] }: { files?: Record<string, string>; newer?: (main: Clone) => void; init?: string[] } = {}): { root: string; remote: string; main: Clone; kim: Clone; sam: Clone } {
  const root = tempRoot();
  const remote = path.join(root, "shop.git");
  git(root, "init", "-q", "--bare", "-b", "main", ...init, remote);
  git(root, "clone", "-q", remote, "main");
  const main = cloneAt(path.join(root, "main"));
  git(main.dir, "switch", "-q", "-c", "main");
  main.write(CART);
  for (const [name, text] of Object.entries(files)) main.write(text, name);
  main.commit("first");
  git(main.dir, "push", "-q", "origin", "main");
  const clone = (name: string) => {
    git(root, "clone", "-q", remote, name);
    const made = cloneAt(path.join(root, name));
    git(made.dir, "switch", "-q", "-c", name);
    return made;
  };
  const sam = clone("sam");
  if (newer) {
    newer(main);
    main.commit("newer");
    git(main.dir, "push", "-q", "origin", "main");
  }
  return { root, remote, main, sam, kim: clone("kim") };
}

/** Whether git merges the two once both have committed what they have: it commits it. */
export function gitMerges(kim: Clone, sam: Clone): "clean" | "conflict" {
  for (const each of [kim, sam]) if (git(each.dir, "status", "--porcelain")) each.commit("work");
  git(kim.dir, "fetch", "-q", sam.dir, "+HEAD:refs/sams");
  const { status, stderr } = spawnSync("git", ["merge-tree", "--write-tree", "HEAD", "refs/sams"], { cwd: kim.dir, env: ENV, encoding: "utf8", windowsHide: true });
  if (status !== 0 && status !== 1) throw new Error(`git merge-tree: ${stderr}`);
  return status === 0 ? "clean" : "conflict";
}

/** What `other`'s app answers when `later`'s asks. `edited`: when each one's agent changed the file, where that is known. */
export async function asked(later: Clone, other: Clone, app = comparisons(), edited: { later: number | null; other: number | null } = { later: null, other: null }): Promise<Compared> {
  const said = await app.numbers(later.file, edited.later);
  return said.result === "numbers" ? app.compare(other.file, said.numbers, edited.other) : said;
}

/** Every file of a checkout and of its repo, to the byte and with its time. */
export function asItIs(dir: string): string[] {
  const common = path.resolve(dir, git(dir, "rev-parse", "--git-common-dir"));
  const filesIn = (folder: string) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  return [...new Set([...filesIn(dir), ...filesIn(common)])].sort().map((f) => `${f} ${fs.statSync(f).mtimeMs} ${createHash("sha256").update(fs.readFileSync(f)).digest("hex")}`);
}
