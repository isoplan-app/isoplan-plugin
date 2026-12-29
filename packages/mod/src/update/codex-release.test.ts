// What people get of the plugin in Codex is released-for-codex/, which only a release writes
// (scripts/release-plugin.mjs), and Codex installs whatever is there on main. So every branch is checked
// here: a new version has to bring it, as the plugin is on that branch, and nothing else may.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";

const repo = path.resolve(modDir, "..", "..");
const { RELEASED, releasedBefore, wrongWithTheRelease } = (await import(pathToFileURL(path.join(repo, "scripts", "codex-release.mjs")).href)) as {
  RELEASED: string;
  releasedBefore(root: string): string | null;
  wrongWithTheRelease(root: string): string | null;
};
const json = (file: string) => JSON.parse(fs.readFileSync(path.join(repo, file), "utf8")) as Record<string, any>;

// A clone of one branch alone, as the check of a Mac makes, doesn't know main.
test.skipIf(!releasedBefore(repo))("this branch gives people in Codex what it gives people in Claude Code: a new version, or nothing", () => {
  expect(wrongWithTheRelease(repo)).toBeNull();
});

test("Codex has a marketplace file of its own, for the same plugin as Claude Code's, from the released copy", () => {
  const [ofCodex, ofClaudeCode] = [json(".agents/plugins/marketplace.json"), json(".claude-plugin/marketplace.json")];
  // People have added it by that name, and Codex refuses an update under another.
  expect(ofCodex.name).toBe(ofClaudeCode.name);
  expect(ofCodex.plugins.map(({ name, source }: Record<string, unknown>) => ({ name, source }))).toEqual([{ name: ofClaudeCode.plugins[0].name, source: { source: "local", path: `./${RELEASED}` } }]);
  expect(ofClaudeCode.plugins[0].source).toBe("./packages/mod");
});

/** A repo laid out as this one, with version 1.0.0 of a small plugin on main and a branch from there. */
function madeUpRepo() {
  const root = tempRoot();
  const at = (file: string) => path.join(root, file);
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), text);
  };
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Sam", "-c", "user.email=sam@example.com", "-c", "core.autocrlf=false", ...args], { cwd: root, windowsHide: true, encoding: "utf8", stdio: "pipe" }).trim();
  const commit = () => (git("add", "-A"), git("commit", "-q", "--allow-empty", "-m", "a change"));
  /** What is on the branch is on main, and a new one starts there. */
  const merge = () => (commit(), git("update-ref", "refs/remotes/origin/main", "HEAD"));
  for (const file of [".gitignore", ".gitattributes", "scripts/codex-release.mjs", "scripts/release-plugin.mjs"]) write(file, fs.readFileSync(path.join(repo, file), "utf8"));
  for (const file of [".claude-plugin/plugin.json", ".codex-plugin/plugin.json", "package.json"]) write(`packages/mod/${file}`, `{\n  "name": "isoplan",\n  "version": "1.0.0"\n}\n`);
  write("packages/mod/src/main.ts", "one");
  write("packages/mod/node_modules/ws/index.js", "not ours");
  write("packages/mod/prompts/brief.md", "the brief\r\n");
  write("packages/mod/build.mjs", `import fs from "node:fs";\nfs.mkdirSync(new URL("dist/", import.meta.url), { recursive: true });\nfs.writeFileSync(new URL("dist/codex.js", import.meta.url), "built from " + fs.readFileSync(new URL("src/main.ts", import.meta.url), "utf8"));\n`);
  write("packages/mod/dist/codex.js", "built from one");
  git("init", "-q", "-b", "main");
  merge();
  const release = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [at("scripts/release-plugin.mjs"), ...args], { cwd: root, windowsHide: true, encoding: "utf8" });
    return { ok: status === 0, said: stdout + stderr };
  };
  const committed = (folder: string) => git("ls-files", folder).split("\n").filter(Boolean).map((file) => file.slice(folder.length + 1));
  const read = (file: string) => fs.readFileSync(at(file), "utf8");
  return { root, write, git, commit, merge, release, committed, read, wrong: () => wrongWithTheRelease(root) };
}

test("a change is merged with no release: Codex's copy isn't touched, and nothing is wrong", () => {
  const r = madeUpRepo();
  r.write("packages/mod/src/main.ts", "two");
  r.write("packages/mod/dist/codex.js", "built from two");
  expect(r.wrong()).toBeNull();
  r.merge();
  expect(r.wrong()).toBeNull();
  expect(r.committed(RELEASED)).toEqual([]);
});

test("a release is one command: the version for both agents, the plugin as built, and Codex's copy of all of it but what only its makers use", () => {
  const r = madeUpRepo();
  r.write("packages/mod/src/main.ts", "two");
  expect(r.release("1.1.0")).toEqual({ ok: true, said: expect.stringMatching(/1\.1\.0/) });
  for (const file of [".claude-plugin/plugin.json", ".codex-plugin/plugin.json", "package.json"]) {
    expect(r.read(`packages/mod/${file}`)).toBe(`{\n  "name": "isoplan",\n  "version": "1.1.0"\n}\n`);
  }
  expect(r.wrong()).toBeNull();
  r.commit();
  expect(r.wrong()).toBeNull();
  expect(r.committed(RELEASED)).toEqual([".claude-plugin/plugin.json", ".codex-plugin/plugin.json", "dist/codex.js", "package.json", "prompts/brief.md"]);
  expect(r.read(`${RELEASED}/dist/codex.js`)).toBe("built from two");
  expect(JSON.parse(r.read(`${RELEASED}/.codex-plugin/plugin.json`))).toMatchObject({ version: "1.1.0" });

  // On main, the next change leaves it as it was released.
  r.merge();
  r.write("packages/mod/prompts/brief.md", "another brief");
  r.commit();
  expect(r.wrong()).toBeNull();

  // A file that a later version has no more goes with it.
  fs.rmSync(path.join(r.root, "packages/mod/prompts/brief.md"));
  r.write("packages/mod/prompts/task.md", "the task");
  expect(r.release("1.2.0").ok).toBe(true);
  r.commit();
  expect(r.committed(RELEASED).filter((file) => file.startsWith("prompts/"))).toEqual(["prompts/task.md"]);
});

test("the version was changed by hand, without the command: it says which one", () => {
  const r = madeUpRepo();
  r.write("packages/mod/.claude-plugin/plugin.json", `{ "name": "isoplan", "version": "1.1.0" }`);
  expect(r.wrong()).toMatch(/pnpm release-plugin 1\.1\.0/);
});

test("something changes on the branch once the release was made there: it has to be made again", () => {
  const r = madeUpRepo();
  r.release("1.1.0");
  r.commit();
  r.write("packages/mod/prompts/brief.md", "a better brief");
  expect(r.wrong()).toMatch(/prompts\/brief\.md[^]*pnpm release-plugin 1\.1\.0/);
  expect(r.release("1.1.0").ok).toBe(true);
  expect(r.wrong()).toBeNull();
});

test("Codex's copy changes with no new version, by hand or by the command: people would get it, so it is refused", () => {
  const r = madeUpRepo();
  expect(r.release("1.1.0").ok).toBe(true);
  r.merge();
  r.write(`${RELEASED}/dist/codex.js`, "not released");
  expect(r.wrong()).toMatch(/released-for-codex\/dist\/codex\.js/);
  r.commit();
  expect(r.wrong()).toMatch(/released-for-codex\/dist\/codex\.js/);
  r.write(`${RELEASED}/dist/codex.js`, "built from one");
  r.write(`${RELEASED}/prompts/new.md`, "not released");
  expect(r.wrong()).toMatch(/released-for-codex\/prompts\/new\.md/);

  r.git("reset", "-q", "--hard", "origin/main");
  r.git("clean", "-qfd");
  r.write("packages/mod/src/main.ts", "two");
  expect(r.release("1.1.0")).toEqual({ ok: false, said: expect.stringMatching(/1\.1\.0 is released already/) });
  expect(r.release("1.0.9")).toEqual({ ok: false, said: expect.stringMatching(/1\.1\.0/) });
  expect(r.release()).toEqual({ ok: false, said: expect.stringMatching(/pnpm release-plugin <version>/) });
  expect(r.release("next")).toEqual({ ok: false, said: expect.stringMatching(/pnpm release-plugin <version>/) });
  expect(r.wrong()).toBeNull();
});

test("a branch from before a release that main has by now is fine as it is", () => {
  const r = madeUpRepo();
  r.git("branch", "earlier");
  r.release("1.1.0");
  r.merge();
  r.git("checkout", "-q", "earlier");
  r.write("packages/mod/prompts/brief.md", "a better brief");
  r.commit();
  expect(r.wrong()).toBeNull();
});
