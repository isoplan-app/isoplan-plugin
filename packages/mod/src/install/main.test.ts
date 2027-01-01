import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "rolldown";
import { expect, test } from "vitest";
import { modDir } from "../data-layer/fixture.js";
import { computer } from "./two-agents-fixture.js";

test("the install script's uninstall takes Claude Code's part out and leaves Codex's runner; its install puts Claude Code's back", async () => {
  const c = computer();
  c.claude.install("0.31.0");
  c.codex.install("0.31.0");
  await c.claude.start("0.31.0");
  await c.codex.start("0.31.0");
  // The real script in Claude Code's copy of the plugin, with the settings it reads. The runner there is a stand-in, and there is no app-release.json.
  const root = path.join(c.paths.plugins, "cache", "isoplan", "isoplan", "0.31.0");
  await build({ cwd: modDir, platform: "node", logLevel: "silent", tsconfig: path.join(modDir, "tsconfig.json"), input: path.join(modDir, "src/install/main.ts"), output: { file: path.join(root, "dist", "install.mjs"), format: "esm", codeSplitting: false } });
  fs.copyFileSync(path.join(modDir, "config.json"), path.join(root, "config.json"));
  const run = (...args: string[]) => {
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: c.claudeDir, ISOPLAN_NO_OS_REGISTRATION: "1", LOCALAPPDATA: path.join(c.root, "local"), HOME: c.root, USERPROFILE: c.root };
    delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(root, "dist", "install.mjs"), ...args], { env, encoding: "utf8", windowsHide: true, timeout: 60000 });
    expect([status, stderr]).toEqual([0, ""]);
    return stdout;
  };
  expect(run("--uninstall")).toContain("which Codex still uses");
  expect(c.isRunning()).toBe(true);
  expect(c.wake().disabled).toBe(true);
  expect(fs.readFileSync(c.paths.settings, "utf8")).not.toContain("wake.mjs");
  expect(run()).toContain("The runner is already running.");
  expect(c.wake().disabled).toBeUndefined();
  expect(fs.readFileSync(c.paths.settings, "utf8")).toContain("wake.mjs");
  expect(c.files()).toContain("agents-set-up.json");
}, 120000);
