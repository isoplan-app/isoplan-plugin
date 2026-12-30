// A file of the work tree in the form git would store it in, now, uncommitted as it is: with its line
// endings, encoding and `$Id$` turned as the repo's settings and .gitattributes say. Two computers' files
// can be compared only so. Compared as they lie on disk, one changed line in a file with Windows line
// endings marked every line of it.
//
// It is what `git add` would store, made in a copy of the index: git leaves the Windows line endings of a
// file alone when the index has it with them, so `git hash-object`, which doesn't look there, gives
// another file. The copy and what is stored are in the temp folder of git-apart.ts.
//
// A repo can have a program of its own turn a file (a `filter`: Git LFS, git-crypt, or any command) or
// merge it (a `merge` driver). Neither is ever run here: a filter may ask for a passphrase, take long or
// write into the repo, as Git LFS does, and what a driver would make of two changes can't be told. Such a
// file isn't compared.

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { copyIndex } from "../handoff/index-copy.js";
import { cantTell } from "./cant-tell.js";
import type { GitApart } from "./git-apart.js";

/** The largest file compared. A longer one is made by a program, and comparing it could take git many seconds after an edit. */
export const MAX_FILE_BYTES = 1024 * 1024;

export interface FileInGit {
  /** Its path from the repo's top, spelled as git has it. */
  path: string;
  /** Its mode in git: a file, or one that can be run. */
  mode: string;
  /** Git's id for its contents. */
  id: string;
  text: string;
}

/** Whether git has something with this mode as a file, rather than as a link or another repo. */
export const isFileMode = (mode: string) => mode.startsWith("100");

export async function inGitsForm(git: GitApart): Promise<FileInGit> {
  const [set, spelled, there] = await Promise.all([settings(git), nameInGit(git), fs.lstat(path.join(git.top, git.file)).catch(() => null)]);
  if (!there) cantTell("the file is gone, or has another name now");
  if (!there.isFile()) cantTell("it isn't a file");
  if (there.size > MAX_FILE_BYTES) cantTell(`the file is ${there.size} bytes, too long to compare`);
  const name = (set.get("core.ignorecase") === "true" && spelled.otherwise) || git.file;
  if (spelled.unmerged) cantTell("a merge in this checkout still has conflicts to settle");
  await turnedByGitAlone(git, name, set);

  const env = { GIT_INDEX_FILE: path.join(git.temp, "index") };
  if (!(await copyIndex(git.index, env.GIT_INDEX_FILE))) await git.ask("read the last commit", ["read-tree", git.head], { env });
  // Line endings git would warn about, or refuse with core.safecrlf, don't matter to a copy nobody keeps.
  await git.ask("read the file", ["-c", "core.safecrlf=false", "update-index", "--add", "--", name], { env });
  const stored = await git.ask("say what it would store", ["--literal-pathspecs", "ls-files", "-s", "-z", "--", name], { env });
  const [, mode = "", id = ""] = /^(\d+) ([0-9a-f]+) 0\t/.exec(stored) ?? cantTell("git didn't store the file");
  if (!isFileMode(mode)) cantTell("git doesn't have it as a file");
  return { path: name, mode, id, text: await textOf(git, id) };
}

/** The contents git has under `id`; a CantTell when they aren't text that can be sent as it is. */
export async function textOf(git: GitApart, id: string): Promise<string> {
  const text = await git.ask("read a version of the file", ["cat-file", "blob", id]);
  // Read as UTF-8, bytes that aren't come out as others, and lines that differ could look the same.
  if (idOf(text, id) !== id) cantTell("the file isn't text in UTF-8");
  if (text.includes("\0")) cantTell("the file isn't text");
  return text;
}

/** The contents of several, in one go; without those that aren't text in UTF-8, or that this clone left out. */
export async function textsOf(git: GitApart, ids: readonly string[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  if (!ids.length) return texts;
  const printed = Buffer.from(await git.ask("read the versions of the file", ["cat-file", "--batch"], { input: ids.map((id) => `${id}\n`).join("") }));
  let at = 0;
  for (const id of ids) {
    // One that isn't UTF-8 was read as something longer or shorter, so the next is looked for by its name.
    at = printed.indexOf(`${id} `, at);
    if (at < 0) break;
    const end = printed.indexOf("\n", at);
    const blob = /^blob (\d+)$/.exec(printed.toString("utf8", at + id.length + 1, end));
    at = end + 1;
    if (!blob) continue;
    const text = printed.toString("utf8", at, at + Number(blob[1]));
    if (idOf(text, id) !== id) continue;
    texts.set(id, text);
    at += Number(blob[1]);
  }
  return texts;
}

/** Git's id for contents, made as `like` was: a repo's ids are all SHA-1 or all SHA-256. */
function idOf(text: string, like: string): string {
  const bytes = Buffer.from(text);
  return createHash(like.length === 40 ? "sha1" : "sha256").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** The git settings this goes by, by their name in lower case. */
async function settings(git: GitApart): Promise<Map<string, string>> {
  const r = await git.git(["config", "-z", "--get-regexp", "^(core\\.ignorecase|merge\\.default|filter\\..*\\.(clean|process))$"]);
  if (r.code !== 0 && r.code !== 1) cantTell(`git couldn't read its settings: ${r.stderr.trim()}`);
  // A filter's own name keeps its capitals: git tells them apart.
  return new Map(r.stdout.split("\0").filter(Boolean).map((entry) => entry.split("\n", 2) as [string, string]));
}

/** How git spells the file, when only the capitals differ from how it was given, and whether a merge left it in conflict. */
async function nameInGit(git: GitApart): Promise<{ otherwise: string | null; unmerged: boolean }> {
  const listed = (await git.ask("read the repo's index", ["ls-files", "-s", "-z", "--", `:(top,literal,icase)${git.file}`])).split("\0").filter(Boolean);
  const entries = listed.map((entry) => ({ stage: entry.slice(0, entry.indexOf("\t")).split(" ")[2], name: entry.slice(entry.indexOf("\t") + 1) }));
  const same = entries.filter((e) => e.name === git.file);
  const other = same.length ? [] : entries.filter((e) => e.name.toLowerCase() === git.file.toLowerCase());
  return { otherwise: other[0]?.name ?? null, unmerged: [...same, ...other].some((e) => e.stage !== "0") };
}

/** A CantTell when a program of the repo's would turn the file, or merge it. */
async function turnedByGitAlone(git: GitApart, name: string, set: ReadonlyMap<string, string>): Promise<void> {
  const said = (await git.ask("read the file's attributes", ["check-attr", "-z", "filter", "merge", "--", name])).split("\0");
  const filter = said[2] ?? "";
  const merge = said[5] ?? "";
  if (["clean", "process"].some((how) => set.get(`filter.${filter}.${how}`))) cantTell(`the repo has the program ${filter} turn the file (.gitattributes)`);
  const driver = merge === "unspecified" ? set.get("merge.default") : merge === "set" || merge === "text" ? undefined : merge;
  if (driver && driver !== "text") cantTell(`the repo has its own way to merge the file (${driver})`);
}
