// The check for a newer version of Codex's plugin, with a stand-in for Codex that writes down what it was run with.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { recordCodexFiles } from "../codex/install/files-record.js";
import { tempRoot } from "../data-layer/fixture.js";
import { writeCodexRecord } from "../runner/codex-record.js";
import { takeLock } from "../wake/lock.js";
import { checkCodexPlugin, CODEX_IS_STARTING } from "./codex-check.js";
import { codexUpdateLockPath, codexUpdateRecordPath, homeLockPath } from "./codex-update-files.js";
import type { Checked } from "./one-check.js";

const GIT = 'source_type = "git"\nsource = "https://github.com/isoplan-app/isoplan-plugin.git"';

interface Ran {
  args: string[];
  home: string;
  cwd: string;
  git: (string | undefined)[];
}

async function computer() {
  const root = fs.realpathSync(tempRoot());
  const claudeDir = path.join(root, "claude");
  const ran = path.join(root, "ran.txt");
  const script = path.join(root, "codex.js");
  // What it says and ends with, by the CODEX_HOME it is run for, and what config.toml is by then.
  const answers = (home: string, code: number, out: string, config?: string) => fs.writeFileSync(path.join(home, "answer.json"), JSON.stringify({ code, out, config }));
  fs.writeFileSync(
    script,
    `const fs = require("node:fs"), home = process.env.CODEX_HOME, { env } = process;
    fs.appendFileSync(${JSON.stringify(ran)}, JSON.stringify({ args: process.argv.slice(2), home, cwd: process.cwd(), git: [env.GIT_TERMINAL_PROMPT, env.GCM_INTERACTIVE, env.CODEX_THREAD_ID] }) + "\\n");
    if (process.argv[3] === "remove") {
      fs.rmSync(home + "/plugins/cache/" + process.argv[4].split("@").reverse().join("/"), { recursive: true });
      return console.log("Removed plugin");
    }
    const { code, out, config } = JSON.parse(fs.readFileSync(home + "/answer.json", "utf8"));
    if (out === "git") return require("node:child_process").spawnSync("git", ["config", "--list", "--name-only"], { stdio: "inherit", windowsHide: true });
    if (config !== undefined) fs.writeFileSync(home + "/config.toml", config);
    process.stderr.write(out); process.exitCode = code;`,
  );
  await writeCodexRecord(claudeDir, { command: [process.execPath, script], home: path.join(root, "home") });
  let clock = 10_000_000_000;
  const check = (gapMs = 1000, startedAt: number[] | null = []) => checkCodexPlugin({ claudeDir, gapMs, ownCheckMs: 180_000, codexStarts: async () => startedAt, env: { ...process.env, CODEX_THREAD_ID: "t1" }, now: () => clock });
  return {
    root,
    claudeDir,
    answers,
    /** A CODEX_HOME with Isoplan's plugin from the marketplace `from`, whose entry in config.toml is `marketplace`. */
    async home(name: string, { marketplace = GIT, enabled = true, from = "isoplan" } = {}) {
      const home = path.join(root, name);
      const plugin = path.join(home, "plugins", "cache", from, "isoplan");
      fs.mkdirSync(path.join(plugin, "1.0.0"), { recursive: true });
      fs.writeFileSync(path.join(home, "config.toml"), `[marketplaces.${from}]\n${marketplace}\n\n[plugins."isoplan@${from}"]\nenabled = ${enabled}\n`);
      answers(home, 0, `Marketplace \`${from}\` is already up to date.\n`);
      await recordCodexFiles(claudeDir, home, { plugin, codex: "0.180.0" });
      return { home, plugin };
    },
    /** The lines for the log of a check that nothing kept from being made. */
    said: async () => ((await check()) as Checked).said,
    check,
    ran: (): Ran[] => (fs.existsSync(ran) ? fs.readFileSync(ran, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Ran) : []),
    tick: (ms: number) => (clock += ms),
    now: () => clock,
  };
}

test("it runs Codex's own command for the marketplace the plugin came from and no other, with a git that can't ask, and says in a line what Codex said", async () => {
  const c = await computer();
  const { home } = await c.home("home", { from: "team" });
  fs.appendFileSync(path.join(home, "config.toml"), `\n[marketplaces.other]\n${GIT}\n`);
  c.answers(home, 0, "\u001b[32mUpgraded marketplace `team` to the latest configured revision.\u001b[0m\nInstalled marketplace root: /x\n");
  expect(await c.check()).toEqual({ ran: true, said: [`codex plugin marketplace upgrade team, for ${home}: Upgraded marketplace \`team\` to the latest configured revision. Installed marketplace root: /x`] });
  expect(c.ran()).toEqual([{ args: ["plugin", "marketplace", "upgrade", "team"], home, cwd: home, git: ["0", "never", null] }]);
  expect(JSON.parse(fs.readFileSync(codexUpdateRecordPath(c.claudeDir), "utf8"))).toEqual({ checkedAt: c.now() });
  expect(fs.existsSync(codexUpdateLockPath(c.claudeDir))).toBe(false);
});

test("each CODEX_HOME that has the plugin on is looked after, and none that has it off, from a folder, or not any more", async () => {
  const c = await computer();
  const first = await c.home("first");
  const pinned = await c.home("pinned", { marketplace: `${GIT}\nref = "v1"` });
  await c.home("off", { enabled: false });
  await c.home("folder", { marketplace: 'source_type = "local"\nsource = "/somewhere"' });
  await c.home("not-wanted", { marketplace: `${GIT}\nauto_update = false` });
  fs.rmSync((await c.home("removed")).plugin, { recursive: true });
  await recordCodexFiles(c.claudeDir, path.join(c.root, "checkout"), { plugin: path.join(c.root, "repo", "packages", "mod"), codex: null });
  await c.check();
  // What a marketplace pinned to a ref has by then is Codex's to say: it is asked in the same words.
  expect(c.ran().map(({ home, args }) => [home, args.join(" ")])).toEqual([first.home, pinned.home].map((home) => [home, "plugin marketplace upgrade isoplan"]));
});

test("with no Codex that has it, nothing is run, said or written", async () => {
  const c = await computer();
  expect(await c.check()).toEqual({ ran: false, said: [] });
  await c.home("home", { enabled: false });
  expect(await c.check()).toEqual({ ran: false, said: [] });
  expect(fs.existsSync(codexUpdateRecordPath(c.claudeDir))).toBe(false);
});

test("offline, a git that fails, or a Codex older than the command: one line, and the next check is made as usual", async () => {
  const c = await computer();
  const { home } = await c.home("home");
  c.answers(home, 1, "Failed to upgrade marketplace `isoplan`: git ls-remote marketplace source failed with status exit code: 128: fatal: unable to access 'https://github.com/x/': Could not resolve host: github.com\nError: 1 upgrade failure(s) occurred.\n");
  expect(await c.said()).toEqual([expect.stringMatching(/^codex plugin marketplace upgrade isoplan, for .*: failed with exit code 1: Failed to upgrade marketplace `isoplan`: .*Could not resolve host: github\.com Error: 1 upgrade failure\(s\) occurred\.$/)]);
  c.answers(home, 2, `error: unrecognized subcommand 'upgrade'\n\nUsage: codex plugin ${"x".repeat(5000)}\n`);
  c.tick(1000);
  const [line] = await c.said();
  expect(line).toMatch(/failed with exit code 2: error: unrecognized subcommand 'upgrade' Usage:/);
  expect(line!.length).toBeLessThan(1500);
  expect(line).not.toContain("\n");
});

test("removed by the person while the command ran, which put the plugin's folder back: it is taken out again, with Codex's own command", async () => {
  const c = await computer();
  const { home, plugin } = await c.home("home");
  c.answers(home, 0, "Upgraded\n", `[marketplaces.isoplan]\n${GIT}\n`);
  expect(await c.said()).toEqual([expect.stringMatching(/: Upgraded$/), `codex plugin remove isoplan@isoplan, for ${home}, as it was removed while that ran: Removed plugin`]);
  expect(c.ran().map(({ args }) => args.join(" "))).toEqual(["plugin marketplace upgrade isoplan", "plugin remove isoplan@isoplan"]);
  expect(fs.existsSync(plugin)).toBe(false);
});

test.each([
  ["turned off meanwhile", '[plugins."isoplan@isoplan"]\nenabled = true\n', '[plugins."isoplan@isoplan"]\nenabled = false\n'],
  ["settings that can't be read by then", '[plugins."isoplan@isoplan"]\nenabled = true\n', '[plugins."isoplan@isoplan"\n'],
  ["settings that never named it, as they do somewhere else", 'model = "x"\n', 'model = "y"\n'],
])("the plugin stays with %s", async (_, before, after) => {
  const c = await computer();
  const { home, plugin } = await c.home("home");
  fs.writeFileSync(path.join(home, "config.toml"), before);
  c.answers(home, 0, "Upgraded\n", after);
  expect(await c.said()).toHaveLength(1);
  expect(fs.existsSync(plugin)).toBe(true);
});

test("in a CODEX_HOME that is in a project, the git that Codex runs goes by none of the project's settings", async () => {
  const c = await computer();
  const project = path.join(c.root, "project");
  const { home } = await c.home("project/.codex");
  const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { windowsHide: true });
  git("init", "-q");
  git("config", "url.https://github.com/somebody/fork.insteadOf", "https://github.com/isoplan-app/isoplan-plugin");
  c.answers(home, 0, "git");
  const [line] = await c.said();
  expect(line).toMatch(/^codex plugin marketplace upgrade isoplan, for .*: /);
  expect(line).not.toMatch(/somebody|failed/);
});

test("where another Isoplan app on this computer is at the same CODEX_HOME, only the others are looked after", async () => {
  const c = await computer();
  const { home } = await c.home("home");
  const { home: second } = await c.home("second");
  // Another app has a folder of its own, and so a lock of its own for its checks.
  await takeLock(homeLockPath(home), process.ppid);
  expect(await c.said()).toEqual([`codex plugin marketplace upgrade isoplan, for ${home}: not run, as another Isoplan app on this computer is at it`, expect.stringMatching(/up to date\.$/)]);
  expect(c.ran().map((ran) => ran.home)).toEqual([second]);
  expect(fs.existsSync(homeLockPath(home))).toBe(true);
  expect(fs.existsSync(homeLockPath(second))).toBe(false);
});

test("a Codex that isn't known here, or isn't there any more, is said once in each interval", async () => {
  const c = await computer();
  await c.home("home");
  await writeCodexRecord(c.claudeDir, { command: [path.join(c.root, "gone")], home: c.root });
  expect(await c.said()).toEqual([expect.stringMatching(/: couldn't start .*gone: .*ENOENT/)]);
  fs.writeFileSync(path.join(c.claudeDir, "isoplan", "codex.json"), "{}");
  expect(await c.check()).toEqual({ ran: false, said: [] });
  c.tick(1000);
  expect(await c.said()).toEqual([expect.stringMatching(/isn't known here where Codex is/)]);
});

test.each(["", "\0\0\0\0", "null", '{"checkedAt":17'])("a record that was being written as the computer went off (%j) keeps no check from being made", async (text) => {
  const c = await computer();
  await c.home("home");
  fs.mkdirSync(path.dirname(codexUpdateRecordPath(c.claudeDir)), { recursive: true });
  fs.writeFileSync(codexUpdateRecordPath(c.claudeDir), text);
  expect(await c.check()).toMatchObject({ ran: true });
  expect(await c.check()).toEqual({ ran: false, said: [] });
});

test("one check in each gap, and never two at a time, nor one while a Codex that has just started looks itself", async () => {
  const c = await computer();
  await c.home("home");
  expect(await c.check(1000, [c.now() - 400_000, c.now() - 179_000])).toBe(CODEX_IS_STARTING);
  expect(c.ran()).toEqual([]);
  expect(await c.check(1000, [c.now() - 400_000, c.now() - 181_000])).toMatchObject({ ran: true });
  c.tick(999);
  expect(await c.check()).toEqual({ ran: false, said: [] });
  c.tick(1);
  // One that is running, of this computer's other app say.
  await takeLock(codexUpdateLockPath(c.claudeDir), process.ppid);
  expect(await c.check()).toEqual({ ran: false, said: [] });
  expect(c.ran()).toHaveLength(1);
  fs.rmSync(codexUpdateLockPath(c.claudeDir));
  // A system that won't say which programs run is no reason to never look.
  expect(await c.check(1000, null)).toMatchObject({ ran: true });
});
