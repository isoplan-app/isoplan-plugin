// check-conflict.ts against real git repos: a remote, this session's clone of it, and another
// person's. Every check also asserts that it left the clone exactly as it was.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { checkConflict, type ConflictChecked, type ConflictToCheck } from "./check-conflict.js";
import { bareRemote, git, setIdentity, workspace } from "./fixture.js";
import { createRunGit, type RunGit } from "./git.js";

const MS = 60000;
// Twelve lines, so a change to one is far enough from a change to another for git to keep them apart.
const PRICES = Array.from({ length: 12 }, (_, n) => `line ${n + 1}\n`);
/** The prices with some lines changed, by number; null leaves one out. */
const prices = (lines: Record<number, string | null> = {}) => PRICES.map((line, n) => (lines[n + 1] === undefined ? line : lines[n + 1] === null ? "" : `${lines[n + 1]}\n`)).join("");

function write(dir: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
}

function commit(dir: string, files: Record<string, string>, message = "change") {
  write(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}

/** This session's clone on `feat/mine`, and Sam's on `feat/sam`, of a repo with src/prices.txt. */
function twoClones(files: Record<string, string> = {}) {
  const root = tempRoot();
  const remote = bareRemote(root, "shop", { "src/prices.txt": prices(), "README.md": "the shop\n", ...files });
  const clone = (name: string, branch: string) => {
    const dir = path.join(root, name);
    git(root, "clone", "-q", remote, dir);
    setIdentity(dir);
    git(dir, "switch", "-q", "-c", branch);
    return dir;
  };
  const mine = clone("mine", "feat/mine");
  const sam = clone("sam", "feat/sam");
  const samPushes = (changes: Record<string, string>, branch = "feat/sam") => {
    commit(sam, changes);
    git(sam, "push", "-q", "origin", `HEAD:${branch}`);
  };
  return { root, remote, mine, sam, samPushes };
}

/** Every file of a checkout and of its .git folder, to the byte and with its time: the work tree, the index, the stashes, each ref and what it was, the config. All but the objects, which git gains. */
function asItIs(dir: string): string[] {
  const common = path.resolve(dir, git(dir, "rev-parse", "--git-common-dir"));
  const filesIn = (folder: string) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  const all = new Set([...filesIn(dir), ...filesIn(common)]);
  // Git itself gives the shared part of an index in two parts a new time whenever it reads the index.
  const timeOf = (f: string) => (path.basename(f).startsWith("sharedindex.") ? "" : fs.statSync(f).mtimeMs);
  return [...all].filter((f) => !f.startsWith(path.join(common, "objects") + path.sep)).sort().map((f) => `${f} ${timeOf(f)} ${createHash("sha256").update(fs.readFileSync(f)).digest("hex")}`);
}

const realGit = createRunGit();

/** The check, with what it left alone asserted; `dir` is the checkout it may not touch. */
async function check(dir: string, o: Partial<ConflictToCheck> = {}): Promise<ConflictChecked> {
  // The files' times no longer match the index's, as after an editor's save: a git command on the real index would write it.
  for (const f of git(dir, "ls-files").split("\n")) if (fs.existsSync(path.join(dir, f))) fs.utimesSync(path.join(dir, f), new Date(), new Date(Date.now() - 5000));
  const before = asItIs(dir);
  const result = await checkConflict({ folder: dir, file: "src/prices.txt", branch: "feat/sam", run: realGit, timeoutMs: MS, ...o });
  expect(asItIs(dir)).toEqual(before);
  return result;
}

const cant = (why: string) => ({ result: "unknown", why: expect.stringContaining(why) });

test("two branches that change different lines of a file merge cleanly", async () => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 2: "sam" }) });
  commit(s.mine, { "src/prices.txt": prices({ 10: "mine" }) });
  expect(await check(s.mine)).toEqual({ result: "clean" });
}, MS);

test("two branches that change the same line conflict: the block is given with the lines around it, marked by whose each side is", async () => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 6: "sam" }) });
  commit(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  const conflict = {
    result: "conflict",
    file: "src/prices.txt",
    blocks: ["line 3\nline 4\nline 5\n<<<<<<< yours\nmine\n=======\nsam\n>>>>>>> feat/sam\nline 7\nline 8\nline 9"],
    says: [],
  };
  expect(await check(s.mine)).toEqual(conflict);
  // The same by the file's full path, and with their branch fetched already.
  git(s.mine, "fetch", "-q", "origin");
  expect(await check(s.mine, { folder: s.root, file: path.join(s.mine, "src", "prices.txt") })).toEqual(conflict);
  // And in other capitals, where those name the same file.
  if (fs.existsSync(path.join(s.mine, "SRC", "Prices.txt"))) expect(await check(s.mine, { file: "SRC/Prices.txt" })).toEqual(conflict);
  // The person's own merge style adds a third part, the lines as they were, which isn't a side's.
  git(s.mine, "config", "merge.conflictStyle", "diff3");
  expect(await check(s.mine)).toEqual(conflict);
}, MS);

test("a conflict only in lines that were on the default branch before this side's work isn't this side's", async () => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 2: "sam" }) });
  // Someone else changed the same line on main after Sam branched, and this session started from there.
  git(s.mine, "switch", "-q", "main");
  commit(s.mine, { "src/prices.txt": prices({ 2: "main" }) });
  git(s.mine, "push", "-q", "origin", "main");
  git(s.mine, "switch", "-q", "-C", "feat/mine");
  commit(s.mine, { "src/prices.txt": prices({ 2: "main", 10: "mine" }) });
  expect(await check(s.mine)).toEqual({ result: "clean" });
  // Once this side changes a line of Sam's too, only that block is given.
  s.samPushes({ "src/prices.txt": prices({ 2: "sam", 10: "sam too" }) });
  const both = await check(s.mine);
  expect(both).toMatchObject({ result: "conflict", blocks: [expect.stringContaining("<<<<<<< yours\nmine\n=======\nsam too\n>>>>>>> feat/sam")] });
  expect(JSON.stringify(both)).not.toContain("main");
  // Nor can this side's lines be told from the rest when its change to the file is on main already.
  git(s.mine, "push", "-q", "origin", "HEAD:main");
  expect(await check(s.mine)).toEqual(cant("is already on main"));
  // With uncommitted work in the same block, they can.
  write(s.mine, { "src/prices.txt": prices({ 2: "main", 10: "mine again" }) });
  expect(await check(s.mine)).toMatchObject({ result: "conflict", blocks: [expect.stringContaining("mine again")] });
}, MS);

test.each(["0", "2"])("a clone that doesn't know its remote's default branch still doesn't after a check (git protocol %s)", async (protocol) => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 6: "sam" }) });
  commit(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  git(s.mine, "config", "protocol.version", protocol);
  git(s.mine, "remote", "set-head", "origin", "--delete");
  // Set to be kept up, too: what the person asked of their own fetches isn't this one's.
  for (const follow of [null, "always"]) {
    if (follow) git(s.mine, "config", "remote.origin.followRemoteHEAD", follow);
    s.samPushes({ "README.md": `sam ${follow}\n` });
    expect(await check(s.mine)).toMatchObject({ result: "conflict" });
  }
}, MS);

test("an index that git keeps in two parts gains no part in the repo's .git, in the main checkout or a worktree", async () => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 6: "sam" }) });
  git(s.mine, "config", "core.splitIndex", "true");
  commit(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  write(s.mine, { "src/prices.txt": prices({ 6: "mine again" }) });
  expect(await check(s.mine)).toMatchObject({ result: "conflict", blocks: [expect.stringContaining("mine again")] });
  const beside = path.join(s.root, "beside");
  git(s.mine, "worktree", "add", "-q", "-b", "feat/beside", beside);
  write(beside, { "src/prices.txt": prices({ 6: "beside" }) });
  expect(await check(beside)).toMatchObject({ result: "conflict", blocks: [expect.stringContaining("beside")] });
}, MS);

test("work that isn't committed counts, whether or not it is staged", async () => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 6: "sam" }) });
  write(s.mine, { "src/prices.txt": prices({ 6: "staged" }), "README.md": "the shop, too\n" });
  git(s.mine, "add", "src/prices.txt");
  expect(await check(s.mine)).toMatchObject({ result: "conflict", blocks: [expect.stringContaining("staged\n=======\nsam")] });
  write(s.mine, { "src/prices.txt": prices({ 6: "saved since" }) });
  expect(await check(s.mine)).toMatchObject({ result: "conflict", blocks: [expect.stringContaining("saved since\n=======\nsam")] });
  // Taken back before the check: nothing of this side's is left in it.
  write(s.mine, { "src/prices.txt": prices() });
  expect(await check(s.mine)).toEqual({ result: "clean" });
}, MS);

test("a file made in this session and never added is checked too, against one of the same name on their branch", async () => {
  const s = twoClones();
  s.samPushes({ "src/new.txt": "sam's\n" });
  write(s.mine, { "src/new.txt": "mine\n" });
  expect(await check(s.mine, { file: "src/new.txt" })).toMatchObject({ result: "conflict", file: "src/new.txt", blocks: ["<<<<<<< yours\nmine\n=======\nsam's\n>>>>>>> feat/sam\n"] });
  // One git is told to ignore is in no commit of this side's.
  write(s.mine, { ".gitignore": "new.txt\n" });
  expect(await check(s.mine, { file: "src/new.txt" })).toEqual(cant("ignored"));
}, MS);

test("a file one side deleted and the other changed is a conflict with no blocks, told in git's words", async () => {
  const s = twoClones({ "old/gone.txt": prices() });
  s.samPushes({ "old/gone.txt": prices({ 6: "sam" }) });
  await fs.promises.rm(path.join(s.mine, "old"), { recursive: true });
  expect(await check(s.mine, { file: "old/gone.txt" })).toEqual({ result: "conflict", file: "old/gone.txt", blocks: [], says: [expect.stringMatching(/old\/gone\.txt deleted in your side and modified in feat\/sam/)] });
  // The other way round.
  await fs.promises.rm(path.join(s.sam, "src", "prices.txt"));
  git(s.sam, "commit", "-qam", "gone");
  git(s.sam, "push", "-q", "origin", "HEAD:feat/sam");
  commit(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  expect(await check(s.mine)).toEqual({ result: "conflict", file: "src/prices.txt", blocks: [], says: [expect.stringMatching(/src\/prices\.txt deleted in feat\/sam and modified in your side/)] });
}, MS);

test("a file either side renamed is still the same file, given by the name the merge has it under", async () => {
  const s = twoClones();
  git(s.sam, "mv", "src/prices.txt", "src/costs.txt");
  s.samPushes({ "src/costs.txt": prices({ 6: "sam" }) });
  commit(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  expect(await check(s.mine)).toMatchObject({ result: "conflict", file: "src/costs.txt", blocks: [expect.stringContaining("<<<<<<< yours\nmine\n=======\nsam\n>>>>>>> feat/sam")] });

  const t = twoClones();
  t.samPushes({ "src/prices.txt": prices({ 6: "sam" }) });
  await fs.promises.rename(path.join(t.mine, "src", "prices.txt"), path.join(t.mine, "src", "costs.txt"));
  write(t.mine, { "src/costs.txt": prices({ 6: "mine" }) });
  expect(await check(t.mine, { file: "src/costs.txt" })).toMatchObject({ result: "conflict", file: "src/costs.txt", blocks: [expect.stringContaining("<<<<<<< yours\nmine\n=======\nsam\n>>>>>>> feat/sam")] });
}, MS);

test("a file that isn't text conflicts as a whole", async () => {
  const s = twoClones({ "logo.bin": "\0one" });
  s.samPushes({ "logo.bin": "\0sam" });
  commit(s.mine, { "logo.bin": "\0mine" });
  expect(await check(s.mine, { file: "logo.bin" })).toEqual({ result: "conflict", file: "logo.bin", blocks: [], says: [expect.stringMatching(/logo\.bin/)] });
}, MS);

test("a branch that isn't pushed, or has nothing in the file yet, can't be checked", async () => {
  const s = twoClones();
  commit(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  expect(await check(s.mine)).toEqual(cant("the remote has no branch feat/sam: it may not be pushed yet"));
  s.samPushes({ "README.md": "Sam's shop\n" });
  expect(await check(s.mine)).toEqual(cant("feat/sam has no change to src/prices.txt that isn't here already"));
}, MS);

test("a git from before merge-tree could merge can't check, and is asked nothing more", async () => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 6: "sam" }) });
  commit(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  const asked: string[][] = [];
  const old: RunGit = async (args) => (asked.push(args), { code: 0, stdout: "git version 2.37.1 (Apple Git-137.1)\n", stderr: "", timedOut: false });
  expect(await check(s.mine, { run: old })).toEqual(cant("2.37.1 (Apple Git-137.1) is too old to check with: it takes 2.38 or later"));
  expect(asked.map((args) => args.at(-1))).toEqual(["version"]);
  // Should one say it is newer than its merge-tree is.
  const lying: RunGit = (args, o) => (args.includes("merge-tree") ? Promise.resolve({ code: 129, stdout: "", stderr: "usage: git merge-tree <base-tree> <branch1> <branch2>", timedOut: false }) : realGit(args, o));
  expect(await check(s.mine, { run: lying })).toEqual(cant("git couldn't merge the two: usage"));
}, MS);

test("a file in a worktree is checked against what that worktree holds, whichever folder the session is in", async () => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 6: "sam" }) });
  const beside = path.join(s.root, "beside");
  git(s.mine, "worktree", "add", "-q", "-b", "feat/beside", beside);
  write(beside, { "src/prices.txt": prices({ 6: "in the worktree" }) });
  const main = asItIs(s.mine);
  expect(await check(beside, { folder: s.mine, file: path.join(beside, "src", "prices.txt") })).toMatchObject({ result: "conflict", blocks: [expect.stringContaining("in the worktree")] });
  expect(asItIs(s.mine)).toEqual(main);
  // The clone's own copy of the file has no change.
  expect(await check(s.mine)).toEqual({ result: "clean" });
}, MS);

test("in a folder of several repos, the check is in the file's own repo and on its own remote", async () => {
  const root = tempRoot();
  const { dir } = workspace(root, "work");
  const sam = workspace(root, "sam").dir;
  // Both repos have the branch; only api's has the change.
  for (const [repo, file, text] of [["api", "server.js", "listen(2);\n"], ["web", "README.md", "the web\n"]] as const) {
    git(path.join(sam, repo), "switch", "-q", "-c", "feat/sam");
    commit(path.join(sam, repo), { [file]: text });
    git(path.join(sam, repo), "push", "-q", "origin", "feat/sam");
  }
  write(path.join(dir, "api"), { "server.js": "listen(3);\n" });
  write(path.join(dir, "web"), { "index.html": "<p>3</p>\n" });
  const web = asItIs(path.join(dir, "web"));
  expect(await check(path.join(dir, "api"), { folder: dir, file: "api/server.js" })).toMatchObject({ result: "conflict", file: "server.js", blocks: [expect.stringContaining("listen(3);\n=======\nlisten(2);")] });
  expect(asItIs(path.join(dir, "web"))).toEqual(web);
  expect(await check(path.join(dir, "web"), { folder: dir, file: "web/index.html" })).toEqual(cant("feat/sam has no change to index.html"));
  expect(await checkConflict({ folder: root, file: "nowhere/at/all.txt", branch: "feat/sam", run: realGit, timeoutMs: MS })).toEqual(cant("isn't in a git checkout"));
}, MS);

test("a branch name git could read as anything but one branch never reaches git", async () => {
  const run: RunGit = async (args) => {
    throw new Error(`git was run: ${args.join(" ")}`);
  };
  for (const branch of ["", "-u", "--upload-pack=touch x", "a:b", "+a:refs/heads/main", "a b", "a\nb", "a*", "a?", "a[b]", "a~1", "a^", "a..b", "a@{1}", "@", "a\\b", "/a", "a/", "a//b", ".a", "a/.b", "a.", "a.lock", "x".repeat(300)]) {
    expect(await checkConflict({ folder: ".", file: "a.txt", branch, run, timeoutMs: MS }), branch).toEqual(cant("isn't a branch name"));
  }
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 6: "sam" }) }, "sam/#12-$&-été_v1.2@home");
  commit(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  expect(await check(s.mine, { branch: "sam/#12-$&-été_v1.2@home" })).toMatchObject({ result: "conflict", blocks: [expect.stringContaining(">>>>>>> sam/#12-$&-été_v1.2@home")] });
}, MS);

test("what git can't settle is a check that couldn't tell: no commit, a merge half done, a remote that is gone, and a check that takes too long", async () => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 6: "sam" }) });
  commit(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  expect(await check(s.mine, { timeoutMs: 0 })).toEqual(cant("the check took too long"));
  const slow: RunGit = (args, o) => (args.includes("ls-remote") ? Promise.resolve({ code: null, stdout: "", stderr: "", timedOut: true }) : realGit(args, o));
  expect(await check(s.mine, { run: slow })).toEqual(cant("the check took too long"));
  const url = git(s.mine, "remote", "get-url", "origin");
  git(s.mine, "remote", "set-url", "origin", path.join(s.root, "gone.git"));
  expect(await check(s.mine)).toEqual(cant("git couldn't ask the remote for feat/sam"));
  git(s.mine, "remote", "set-url", "origin", url);

  git(s.mine, "fetch", "-q", "origin", "feat/sam:refs/heads/sams");
  expect(() => git(s.mine, "merge", "-q", "sams")).toThrow();
  expect(await check(s.mine)).toEqual(cant("a merge in this checkout still has conflicts to settle"));

  const empty = path.join(s.root, "empty");
  git(s.root, "init", "-q", empty);
  write(empty, { "a.txt": "a\n" });
  expect(await checkConflict({ folder: empty, file: "a.txt", branch: "feat/sam", run: realGit, timeoutMs: MS })).toEqual(cant("the repo has no commit yet"));
}, MS);

test("the repo's own hooks aren't run", async () => {
  const s = twoClones();
  s.samPushes({ "src/prices.txt": prices({ 6: "sam" }) });
  const ran = path.join(s.root, "ran");
  for (const hook of ["post-index-change", "reference-transaction"]) fs.writeFileSync(path.join(s.mine, ".git", "hooks", hook), `#!/bin/sh\necho ${hook} >> "${ran.replaceAll("\\", "/")}"\n`, { mode: 0o755 });
  write(s.mine, { "src/prices.txt": prices({ 6: "mine" }) });
  // They do run for a git command of the person's.
  git(s.mine, "add", "src/prices.txt");
  expect(fs.existsSync(ran)).toBe(true);
  await fs.promises.rm(ran);
  expect(await checkConflict({ folder: s.mine, file: "src/prices.txt", branch: "feat/sam", run: realGit, timeoutMs: MS })).toMatchObject({ result: "conflict" });
  expect(fs.existsSync(ran)).toBe(false);
}, MS);
