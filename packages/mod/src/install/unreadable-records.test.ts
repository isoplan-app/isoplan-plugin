import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { wakeRecordPath } from "../wake/wake.js";
import { agentsSetUpPath, agentStates, recordAgent, recordedState } from "./agents-set-up.js";
import { WAKE_EVENTS, wakeCommand, wakeScriptPath } from "./install.js";
import { computer } from "./two-agents-fixture.js";
import { uninstallInBackground } from "./uninstall.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

// Both agents set up and the computer paired.
async function both() {
  const c = computer();
  c.claude.install("0.31.0");
  c.codex.install("0.31.0");
  await c.claude.start("0.31.0");
  await c.codex.start("0.31.0");
  c.write(path.join(c.isoplan, "pairing.json"), "{}");
  const inBackground = () => uninstallInBackground(c.paths, { recheckMs: 0, runner: { waitMs: 5000 } });
  const hooks = () => WAKE_EVENTS.filter((event) => fs.readFileSync(c.paths.settings, "utf8").includes(event)).length;
  return { ...c, inBackground, hooks };
}

const DAMAGED = [["empty", ""], ["cut short", '{ "codex": { "home": "C:'], ["not a record", "[]"], ["zeroes, as a power cut leaves", "\0\0\0\0"]] as const;
const SHARED = ["pairing.json", "runner", "wake.mjs"];

// Another program has `file` open for itself, as a scanner or a backup may; until `release`.
async function heldByAnother(file: string): Promise<() => Promise<void>> {
  if (process.platform !== "win32") {
    fs.chmodSync(file, 0);
    return async () => fs.chmodSync(file, 0o600);
  }
  const holder = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'None'); 'held'; Start-Sleep 30; $f.Close()`], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((r) => holder.stdout.once("data", r));
  return async () => {
    holder.kill();
    await new Promise((r) => holder.once("exit", r));
  };
}

test.each(DAMAGED)("Claude Code's plugin goes while the record of the other agents is %s: what they share stays", async (_, text) => {
  const c = await both();
  fs.writeFileSync(agentsSetUpPath(c.claudeDir), text);
  c.claude.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(expect.arrayContaining(SHARED));
  expect(c.isRunning()).toBe(true);
  expect(c.hooks()).toBe(0);
  // Codex's next start writes the record again.
  await c.codex.start("0.31.0");
  expect(await agentStates(c.paths)).toEqual({ codex: "enabled" });
});

test("Claude Code's plugin goes while another program holds the record of the other agents: what they share stays", async () => {
  const c = await both();
  const release = await heldByAnother(agentsSetUpPath(c.claudeDir));
  try {
    c.claude.uninstall();
    await c.inBackground();
    expect(c.files()).toEqual(expect.arrayContaining(SHARED));
    expect(c.isRunning()).toBe(true);
    // Nor is what can't be read written over, or an agent it may name forgotten.
    await expect(recordAgent(c.claudeDir, "codex", c.codex.setUp())).rejects.toThrow();
  } finally {
    await release();
  }
  expect(await agentStates(c.paths)).toEqual({ codex: "enabled" });
}, 60000);

test.each(DAMAGED)("Codex's plugin goes while wake.json is %s: what Claude Code uses stays", async (_, text) => {
  const c = await both();
  fs.writeFileSync(wakeRecordPath(c.claudeDir), text);
  // Its sessions are still reported, as they were before another agent could be here.
  expect(await recordedState(c.paths)).toBe("enabled");
  c.codex.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(expect.arrayContaining(SHARED));
  expect(c.files()).not.toContain("agents-set-up.json");
  expect(c.isRunning()).toBe(true);
  expect(c.hooks()).toBe(2);
});

test("a wake.json that Codex's start had to write anew doesn't lose Claude Code, whose hooks are still in its settings", async () => {
  const c = await both();
  fs.writeFileSync(wakeRecordPath(c.claudeDir), "");
  await c.codex.start("0.31.0");
  expect(Object.keys(c.wake())).toEqual(["runner"]);
  expect(await agentStates(c.paths)).toEqual({ "claude-code": "enabled", codex: "enabled" });
  c.codex.uninstall();
  await c.inBackground();
  expect(c.files()).toEqual(expect.arrayContaining(SHARED));
  expect(c.isRunning()).toBe(true);
});

test("with Codex alone, a damaged wake.json doesn't stand for Claude Code: its sessions stay out, and Codex's uninstall takes everything", async () => {
  const c = computer();
  c.write(c.paths.settings, JSON.stringify({ model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: wakeCommand(wakeScriptPath(path.join(c.root, "other"))) }] }] } }));
  c.codex.install("0.31.0");
  await c.codex.start("0.31.0");
  fs.writeFileSync(wakeRecordPath(c.claudeDir), "");
  expect(await recordedState(c.paths)).toBe("disabled");
  c.codex.uninstall();
  await uninstallInBackground(c.paths, { recheckMs: 0, runner: { waitMs: 5000 } });
  expect(c.files()).toBeNull();
});
