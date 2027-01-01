import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { agentSessionsDir } from "../data-layer/agent-events/saved-state.js";
import { writeCodexRecord } from "../runner/codex-record.js";
import { agentsWithPluginOn, agentStates, codexSetUp, recordedState, setUpState } from "./agents-set-up.js";
import { installWake, isUninstalling, wakeCommand, wakeScriptPath } from "./install.js";
import { underInstallLock } from "./install-lock.js";
import { computer } from "./two-agents-fixture.js";
import { uninstall, uninstallInBackground, type UninstallOptions } from "./uninstall.js";

// Every start waits for its turn at the computer's files, which takes seconds on a busy computer.
vi.setConfig({ testTimeout: 30000 });

const person = { model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } };

// Both agents set up at one version, the computer paired, and the person's own settings beside the hooks.
async function both() {
  const c = computer();
  c.write(c.paths.settings, JSON.stringify(person));
  c.claude.install("0.31.0");
  c.codex.install("0.31.0");
  await c.claude.start("0.31.0");
  await c.codex.start("0.31.0");
  c.write(path.join(c.isoplan, "pairing.json"), "{}");
  c.write(path.join(c.isoplan, "config.json"), "{}");
  // What is known of Codex's sessions, and where Codex is, which are Codex's part alone.
  c.write(path.join(agentSessionsDir(c.claudeDir, "codex"), "s1.json"), "{}");
  await writeCodexRecord(c.claudeDir, { command: [process.execPath], home: c.codexHome });
  const settings = () => JSON.parse(fs.readFileSync(c.paths.settings, "utf8")) as typeof person;
  const inBackground = (options: Pick<UninstallOptions, "ownParts"> = {}) => uninstallInBackground(c.paths, { recheckMs: 0, runner: { waitMs: 5000 }, ...options });
  return { ...c, settings, inBackground };
}

const OF_CODEX = ["agent-sessions", "agents-set-up.json", "codex.json"];
const BOTH = [...OF_CODEX, "config.json", "pairing.json", "runner", "wake.json", "wake.mjs"].sort();

test("only Codex: the machine's files and its runner, and nothing of Claude Code's", async () => {
  const c = computer();
  c.codex.install("0.31.0");
  expect(await c.codex.start("0.31.0")).toBe("started");
  expect(c.files()).toEqual(["agents-set-up.json", "runner", "wake.json", "wake.mjs"]);
  expect(Object.keys(c.wake())).toEqual(["runner"]);
  // Isoplan's folder is all there is of ~/.claude: no settings.json.
  expect(fs.readdirSync(c.claudeDir)).toEqual(["isoplan"]);
  expect(await agentStates(c.paths)).toEqual({ codex: "enabled" });
  // Claude Code's sessions, should there be any, aren't reported.
  expect(await recordedState(c.paths)).toBe("disabled");
  const said = c.log.splice(0);
  expect(said).toHaveLength(4);
  expect(await c.codex.start("0.31.0")).toBe("running");
  expect(c.log).toEqual([]);
});

test("Codex's start never reads or writes a settings.json that is there, broken or not", async () => {
  const c = computer();
  c.write(c.paths.settings, "{ broken");
  c.codex.install("0.31.0");
  expect(await c.codex.start("0.31.0")).toBe("started");
  c.codex.uninstall();
  await uninstallInBackground(c.paths, { recheckMs: 0, runner: { waitMs: 5000 } });
  expect(fs.readFileSync(c.paths.settings, "utf8")).toBe("{ broken");
  expect(c.files()).toBeNull();
});

test("Claude Code beside Codex: each start keeps the other's record, and Claude Code's part is as it is alone", async () => {
  const c = await both();
  expect(c.files()).toEqual(BOTH);
  expect(c.wake().dataLayer).toContain("data-layer.js");
  expect(await agentsWithPluginOn(c.paths)).toEqual(["claude-code", "codex"]);
  const alone = computer();
  alone.write(alone.paths.settings, JSON.stringify(person));
  alone.claude.install("0.31.0");
  await alone.claude.start("0.31.0");
  const local = (text: string) => text.replaceAll(alone.root.replaceAll("\\", "/"), c.root.replaceAll("\\", "/")).replaceAll(JSON.stringify(alone.root).slice(1, -1), JSON.stringify(c.root).slice(1, -1));
  expect(fs.readFileSync(c.paths.settings, "utf8")).toBe(local(fs.readFileSync(alone.paths.settings, "utf8")));
  expect(fs.readFileSync(path.join(c.isoplan, "wake.json"), "utf8")).toBe(local(fs.readFileSync(path.join(alone.isoplan, "wake.json"), "utf8")));
  await c.claude.start("0.31.0");
  expect(await agentsWithPluginOn(c.paths)).toEqual(["claude-code", "codex"]);
});

test("Claude Code's plugin goes first: only its own part does, and Codex goes on with the same runner and pairing", async () => {
  const c = await both();
  c.claude.uninstall();
  await c.inBackground();
  expect(c.settings()).toEqual(person);
  expect(c.files()).toEqual(BOTH);
  expect(Object.keys(c.wake())).toEqual(["runner"]);
  expect(c.isRunning()).toBe(true);
  expect(await recordedState(c.paths)).toBe("disabled");
  expect(await c.codex.start("0.31.0")).toBe("running");
  // The last one takes the rest, but for what the person wrote.
  c.codex.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(["config.json"]);
  expect(c.isRunning()).toBe(false);
  expect(c.settings()).toEqual(person);
});

test("Codex's plugin goes first: its own part does, Claude Code's stays as it was, and Claude Code goes last", async () => {
  const c = await both();
  const hooks = fs.readFileSync(c.paths.settings, "utf8");
  const wake = c.wake();
  const setUp = c.codex.setUp();
  c.codex.uninstall();
  const gone: unknown[] = [];
  await c.inBackground({ ownParts: { codex: async (it) => (gone.push(it), []) } });
  expect(gone).toEqual([{ ...setUp, isUninstalled: true }]);
  expect(c.files()).toEqual(BOTH.filter((name) => !OF_CODEX.includes(name)));
  expect(c.wake()).toEqual(wake);
  expect(fs.readFileSync(c.paths.settings, "utf8")).toBe(hooks);
  expect(c.isRunning()).toBe(true);
  expect(await c.claude.start("0.31.0")).toBe("running");
  c.claude.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(["config.json"]);
  expect(c.isRunning()).toBe(false);
  expect(c.settings()).toEqual(person);
});

test("each agent's record of its update checks goes with its plugin", async () => {
  const c = await both();
  for (const name of ["update.json", "update.lock", "codex-update.json", "codex-update.lock"]) c.write(path.join(c.isoplan, name), "{}");
  c.codex.uninstall();
  await c.inBackground();
  expect(c.files()!.filter((name) => name.includes("update"))).toEqual(["update.json", "update.lock"]);
  c.codex.install("0.31.0");
  await c.codex.start("0.31.0");
  c.write(path.join(c.isoplan, "codex-update.json"), "{}");
  c.claude.uninstall();
  await c.inBackground();
  expect(c.files()!.filter((name) => name.includes("update"))).toEqual(["codex-update.json"]);
  c.codex.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(["config.json"]);
});

test("both gone before anything noticed: one uninstall takes out both agents' parts and everything shared", async () => {
  const c = await both();
  c.claude.uninstall();
  c.codex.uninstall();
  const gone: string[] = [];
  await c.inBackground({ ownParts: { codex: async () => (gone.push("codex"), []) } });
  expect(gone).toEqual(["codex"]);
  expect(c.files()).toEqual(["config.json"]);
  expect(c.settings()).toEqual(person);
  expect(c.isRunning()).toBe(false);
});

test("an agent's own part that can't be taken out leaves the rest, for the next try", async () => {
  const c = await both();
  c.claude.uninstall();
  c.codex.uninstall();
  await c.inBackground({ ownParts: { codex: () => Promise.reject(new Error("hooks.json isn't valid JSON")) } });
  expect(c.files()).toEqual([...BOTH, "uninstall.json", "uninstall.log"].sort());
  expect(c.isRunning()).toBe(true);
  expect(fs.readFileSync(path.join(c.isoplan, "uninstall.log"), "utf8")).toContain("hooks.json isn't valid JSON");
});

test("the wait after one agent's uninstall failed, and why it did, stay through the other's starts, and end with its own", async () => {
  const c = await both();
  const FAILED = ["uninstall.json", "uninstall.log"];
  fs.writeFileSync(c.paths.settings, "{ broken");
  c.claude.uninstall();
  await c.inBackground();
  await c.codex.start("0.31.0");
  expect(c.files()).toEqual(expect.arrayContaining(FAILED));
  expect(await isUninstalling(c.claudeDir)).toBe(true);
  // Installed again there, it is wanted after all.
  c.write(c.paths.settings, JSON.stringify(person));
  c.claude.install("0.31.0");
  await c.claude.start("0.31.0");
  expect(c.files()).toEqual(BOTH);
  // The other way round.
  c.codex.uninstall();
  await c.inBackground({ ownParts: { codex: () => Promise.reject(new Error("hooks.json isn't valid JSON")) } });
  await c.claude.start("0.31.0");
  expect(c.files()).toEqual(expect.arrayContaining(FAILED));
  c.codex.install("0.31.0");
  await c.codex.start("0.31.0");
  expect(c.files()).toEqual(BOTH);
});

test("opted out of Claude Code beside Codex: Claude Code's sessions stay out, whatever Codex does, until its install script", async () => {
  const c = await both();
  const { changes, isDone } = await uninstall(c.paths, { optOut: true });
  expect(isDone).toBe(true);
  expect(changes.at(-1)).toBe("kept the runner, the pairing and the rest of what the agents share, which Codex still uses");
  expect(c.settings()).toEqual(person);
  const { runner } = c.wake();
  expect(c.wake()).toEqual({ disabled: true, runner });
  expect(await recordedState(c.paths)).toBe("disabled");
  // Claude Code's plugin is still installed: its sessions start no runner, put no hook back, and take nothing of Codex's.
  expect(await c.claude.start("0.31.0")).toBe("not-installed");
  expect(c.settings()).toEqual(person);
  expect(await c.codex.start("0.31.0")).toBe("running");
  expect(c.files()).toEqual(BOTH);
  // A newer version of Codex's plugin keeps the opt-out as it records the runner, and so does its uninstall.
  c.codex.install("0.32.0");
  expect(await c.codex.start("0.32.0")).toBe("started");
  expect(c.wake()).toEqual({ disabled: true, runner });
  c.codex.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(["config.json", "wake.json"]);
  expect(c.wake()).toEqual({ disabled: true });
  // Only the install script takes it away.
  const dist = path.join(c.paths.plugins, "cache", "isoplan", "isoplan", "0.31.0", "dist");
  await installWake(c.paths, path.join(dist, "data-layer.js"), path.join(dist, "wake.js"), { runnerFrom: path.dirname(dist) });
  expect(c.wake().disabled).toBeUndefined();
  expect(c.settings().hooks.Stop.at(-1)?.hooks[0]?.command).toBe(wakeCommand(wakeScriptPath(c.claudeDir)));
});

test("Codex installed again during its uninstall keeps what is there", async () => {
  const c = computer();
  c.codex.install("0.31.0");
  await c.codex.start("0.31.0");
  c.codex.uninstall();
  await uninstallInBackground(c.paths, { recheckMs: 0, runner: { waitMs: 5000, commandOf: async () => null }, ownParts: { codex: async () => (c.codex.install("0.31.0"), []) } });
  expect(c.files()).toEqual(["agents-set-up.json", "runner", "wake.json", "wake.mjs"]);
  expect(await c.codex.start("0.31.0")).toBe("started");
});

test("Codex's plugin turned off is still set up here, and not on: what the agents share stays, and its start runs nothing", async () => {
  const c = await both();
  c.codex.turn("off");
  expect(await agentStates(c.paths)).toEqual({ "claude-code": "enabled", codex: "disabled" });
  expect(await agentsWithPluginOn(c.paths)).toEqual(["claude-code"]);
  c.claude.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(BOTH);
  expect(await c.codex.start("0.31.0")).toBeNull();
  c.codex.turn("on");
  expect(await c.codex.start("0.31.0")).toBe("running");
});

test("what another program saves in settings.json while an install waits for its turn is kept", async () => {
  const c = computer();
  c.write(c.paths.settings, JSON.stringify(person));
  c.claude.install("0.31.0");
  let start: Promise<unknown> | undefined;
  await underInstallLock(c.claudeDir, async () => {
    start = c.claude.start("0.31.0");
    await new Promise((r) => setTimeout(r, 300));
    c.write(c.paths.settings, JSON.stringify({ ...person, model: "sonnet" }));
  });
  await start;
  const settings = JSON.parse(fs.readFileSync(c.paths.settings, "utf8")) as typeof person;
  expect(settings.model).toBe("sonnet");
  expect(settings.hooks.Stop).toHaveLength(2);
});

test("a session of a plugin that has gone installs nothing", async () => {
  const c = computer();
  c.codex.install("0.31.0");
  const start = c.codex.start;
  c.codex.uninstall();
  expect(await start("0.31.0")).toBeNull();
  expect(c.files()).toBeNull();
});

test("Codex's plugin counts as uninstalled only once its folder is known to be gone, whatever version is in it", async () => {
  const c = computer();
  c.codex.install("0.31.0");
  const setUp = c.codex.setUp();
  expect(setUp).toEqual({ home: c.codexHome, plugin: path.join(c.codexHome, "plugins", "cache", "isoplan", "isoplan") });
  c.codex.install("0.32.0");
  expect(await setUpState(setUp)).toBe("enabled");
  c.write(path.join(c.codexHome, "config.toml"), "[features]\nplugins = false\n");
  expect(await setUpState(setUp)).toBe("disabled");
  c.codex.turn("on");
  expect(await setUpState(setUp)).toBe("enabled");
  c.codex.uninstall();
  expect(await setUpState(setUp)).toBe("uninstalled");
  // Its config folder has the plugin's in it, so with the one there the other's drive is as well.
  expect(await setUpState({ ...setUp, otherDrive: true })).toBe("uninstalled");
  // A plugin elsewhere may be on a drive that is away, by its record or behind a link that leads nowhere.
  expect(await setUpState({ home: c.codexHome, plugin: path.join(c.root, "checkout", "mod"), otherDrive: true })).toBe("enabled");
  fs.rmSync(path.join(c.codexHome, "plugins"), { recursive: true });
  fs.symlinkSync(path.join(c.root, "drive"), path.join(c.codexHome, "plugins"), "junction");
  expect(await setUpState(setUp)).toBe("enabled");
  // A plugin loaded from a folder of the person's is that folder.
  expect(codexSetUp(c.codexHome, path.join(c.root, "checkout", "mod")).plugin).toBe(path.join(c.root, "checkout", "mod"));
});

test("a config folder of Codex's that isn't there any more may have been moved, and on another drive may be away; ~/.codex, where Codex always looks, was removed", async () => {
  const c = computer();
  const at = (home: string) => ({ home, plugin: path.join(home, "plugins", "cache", "isoplan", "isoplan") });
  const shop = at(path.join(c.root, "shop", ".codex"));
  expect(await setUpState(shop)).toBe("gone");
  expect(await setUpState({ ...shop, otherDrive: true })).toBe("enabled");
  vi.stubEnv("HOME", c.root);
  vi.stubEnv("USERPROFILE", c.root);
  try {
    expect(await setUpState(at(path.join(c.root, ".codex")))).toBe("uninstalled");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("Codex's config folder is gone with its project: that takes nothing off the computer, and keeps nothing on it once Claude Code's plugin goes", async () => {
  const c = await both();
  fs.rmSync(c.codexHome, { recursive: true });
  expect(await agentStates(c.paths)).toEqual({ "claude-code": "enabled", codex: "gone" });
  await c.inBackground();
  expect(c.files()).toEqual(BOTH);
  c.claude.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(["config.json"]);
  expect(c.isRunning()).toBe(false);
});

test("on a drive that is away it keeps what the agents share, whatever has the drive's letter or folder now", async () => {
  const c = await both();
  c.write(path.join(c.isoplan, "agents-set-up.json"), JSON.stringify({ codex: { ...c.codex.setUp(), otherDrive: true } }));
  fs.rmSync(c.codexHome, { recursive: true });
  c.claude.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(BOTH);
  expect(c.isRunning()).toBe(true);
});
