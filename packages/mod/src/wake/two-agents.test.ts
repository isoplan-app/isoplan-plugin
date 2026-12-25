import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "rolldown";
import { beforeAll, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { runnerAppDir, wakeScriptPath } from "../install/install.js";
import { computer } from "../install/two-agents-fixture.js";
import { stopIfAllOff, uninstallIfGone } from "../runner/uninstalled-plugins.js";
import { startFromOutside } from "./outside.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

// The wake hook's own script, as install copies it into place.
let bundle = "";
beforeAll(async () => {
  bundle = path.join(tempRoot(), "wake.mjs");
  await build({ cwd: modDir, platform: "node", logLevel: "silent", tsconfig: path.join(modDir, "tsconfig.json"), input: path.join(modDir, "src/wake/main.ts"), output: { file: bundle, format: "esm", codeSplitting: false } });
}, 60000);

// Codex set up on a computer with Claude Code's plugin, or without it, and the real wake.mjs in place.
async function machine({ claude = true } = {}) {
  const c = computer();
  c.codex.install("0.31.0");
  if (claude) {
    c.claude.install("0.31.0");
    await c.claude.start("0.31.0");
  }
  await c.codex.start("0.31.0");
  fs.copyFileSync(bundle, wakeScriptPath(c.claudeDir));
  fs.copyFileSync(path.join(modDir, "runner.json"), path.join(runnerAppDir(c.claudeDir), "runner.json"));
  const prompt = () => {
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: c.claudeDir, ISOPLAN_NO_OS_REGISTRATION: "1" };
    delete env.CLAUDE_PROJECT_DIR;
    delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
    return spawnSync(process.execPath, [wakeScriptPath(c.claudeDir)], { env, input: JSON.stringify({ cwd: c.root }), encoding: "utf8", windowsHide: true, timeout: 20000 });
  };
  const asked: string[][] = [];
  const outside = () => startFromOutside({ paths: c.paths, spawn: (args) => void asked.push(args) });
  const disable = () => c.write(c.paths.settings, JSON.stringify({ enabledPlugins: { "isoplan@isoplan": false } }));
  return { ...c, prompt, outside, asked, disable };
}

const until = async (done: () => boolean, what: string, ms = 30000) => {
  for (const end = Date.now() + ms; !done(); await new Promise((r) => setTimeout(r, 100))) if (Date.now() > end) throw new Error(`never happened: ${what}`);
};

test("the plugin disabled in Claude Code stops the runner only where no other agent uses it", async () => {
  const c = await machine();
  c.disable();
  expect(c.prompt()).toMatchObject({ status: 0, stdout: "" });
  expect(c.isRunning()).toBe(true);
  expect(await c.outside()).toBe("running");
  // Codex's plugin gone and taken out, it is Claude Code's alone again.
  c.codex.uninstall();
  fs.rmSync(path.join(c.isoplan, "agents-set-up.json"));
  expect(c.prompt()).toMatchObject({ status: 0, stdout: "" });
  await until(() => !c.isRunning(), "the runner stopped");
  expect(await c.outside()).toBe("disabled");
});

test("a prompt in Claude Code notices that Codex's plugin has gone, and its uninstall leaves the runner to Claude Code", async () => {
  const c = await machine();
  c.codex.uninstall();
  expect(c.prompt()).toMatchObject({ status: 0, stdout: "" });
  await until(() => !c.files()!.includes("agents-set-up.json") && !c.files()!.includes("uninstall.json"), "Codex's part was taken out");
  expect(c.isRunning()).toBe(true);
  expect(c.wake().dataLayer).toContain("0.31.0");
  expect(fs.existsSync(wakeScriptPath(c.claudeDir))).toBe(true);
}, 60000);

test("from outside a session, the runner starts for any agent that has the plugin on, and an uninstalled one is taken out", async () => {
  const c = await machine();
  const uninstalls = [[wakeScriptPath(c.claudeDir), "--uninstall"]];
  expect(await c.outside()).toBe("running");
  expect(c.asked).toEqual([]);
  c.claude.uninstall();
  expect(await c.outside()).toBe("running");
  expect(c.asked.splice(0)).toEqual(uninstalls);
  c.codex.uninstall();
  expect(await c.outside()).toBe("uninstalling");
  expect(c.asked.splice(0)).toEqual(uninstalls);
  c.claude.install("0.31.0");
  c.disable();
  expect(await c.outside()).toBe("disabled");
  expect(c.asked).toEqual(uninstalls);
});

test("where only Codex has the plugin, the runner notices that it has gone; Claude Code's is the wake hook's to notice", async () => {
  const c = await machine({ claude: false });
  const asked: string[][] = [];
  const look = () => uninstallIfGone(c.paths, (args) => asked.push(args));
  expect(await look()).toBe(false);
  c.codex.uninstall();
  expect(await look()).toBe(true);
  expect(asked).toEqual([[wakeScriptPath(c.claudeDir), "--uninstall"]]);
  const other = await machine();
  other.claude.uninstall();
  expect(await uninstallIfGone(other.paths, (args) => asked.push(args))).toBe(false);
});

test("with the plugin off in every agent the runner stops, and nothing starts it until it is on again", async () => {
  const c = await machine({ claude: false });
  const stop = () => stopIfAllOff(c.paths, (args, cwd) => void spawnSync(process.execPath, args, { cwd, env: { ...process.env, ISOPLAN_NO_OS_REGISTRATION: "1" }, windowsHide: true, timeout: 20000 }));
  expect(await stop()).toBe(false);
  c.codex.turn("off");
  expect(await stop()).toBe(true);
  await until(() => !c.isRunning(), "the runner stopped");
  expect(await c.outside()).toBe("disabled");
  expect(await c.codex.start("0.31.0")).toBeNull();
  c.codex.turn("on");
  expect(await c.outside()).toBe("started");
}, 60000);

test("the plugin off in Codex leaves the runner to Claude Code for as long as it is on there", async () => {
  const c = await machine();
  const asked: string[][] = [];
  const look = () => stopIfAllOff(c.paths, (args) => asked.push(args));
  c.codex.turn("off");
  expect(await look()).toBe(false);
  expect(await c.outside()).toBe("running");
  c.disable();
  expect(await look()).toBe(true);
  expect(asked).toEqual([[wakeScriptPath(c.claudeDir)]]);
  // As a prompt in Claude Code does.
  expect(c.prompt()).toMatchObject({ status: 0, stdout: "" });
  await until(() => !c.isRunning(), "the runner stopped");
  // Uninstalled there, and off in Codex; also where that uninstall failed, and holds off.
  const gone = await machine();
  gone.write(path.join(gone.isoplan, "uninstall.json"), JSON.stringify({ pid: 0, until: Date.now() + 3600000 }));
  gone.codex.turn("off");
  gone.claude.uninstall();
  expect(gone.prompt()).toMatchObject({ status: 0, stdout: "" });
  await until(() => !gone.isRunning(), "the runner stopped");
  const alone = await machine();
  alone.disable();
  alone.codex.uninstall();
  expect(await stopIfAllOff(alone.paths, (args) => asked.push(args))).toBe(false);
}, 60000);

test("the last agent's plugin gone, the uninstall the runner starts ends the runner, outlives it, and takes everything out", async () => {
  const c = await machine({ claude: false });
  fs.copyFileSync(path.join(modDir, "config.json"), path.join(runnerAppDir(c.claudeDir), "config.json"));
  // The person's own file: it stays, and keeps the wait for running sessions short here.
  c.write(path.join(c.isoplan, "config.json"), JSON.stringify({ streamSeconds: 1 }));
  c.codex.uninstall();
  // What the uninstall runs with: nothing of the operating system's is looked at (src/wake/main.ts).
  const before = process.env.ISOPLAN_NO_OS_REGISTRATION;
  process.env.ISOPLAN_NO_OS_REGISTRATION = "1";
  try {
    expect(await uninstallIfGone(c.paths)).toBe(true);
  } finally {
    if (before === undefined) delete process.env.ISOPLAN_NO_OS_REGISTRATION;
    else process.env.ISOPLAN_NO_OS_REGISTRATION = before;
  }
  await until(() => c.files()?.join() === "config.json", "everything was taken out", 60000);
  expect(c.isRunning()).toBe(false);
  expect(fs.readdirSync(c.claudeDir)).toEqual(["isoplan"]);
}, 90000);
