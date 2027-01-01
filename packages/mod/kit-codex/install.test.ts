// The plugin on a computer that is connected to an office: it puts its own part of Codex in place by
// itself, once, whoever opens Codex and how often, keeps it over an update, and takes it out again.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { configPath, hooksPath } from "../src/codex/install/own-parts.js";
import { runnerCopiedFrom } from "../src/install/runner-copy.js";
import { readCodexRecord } from "../src/runner/codex-record.js";
import { HOOK_ENTRIES } from "../src/codex/hook-tool/hook-entries.js";
import { codexKit, trustAll, type CodexKit, type KitOptions } from "./kit.js";
import { withWindows } from "./processes.js";
import { runCodex } from "./run-codex.js";
import { releaseForCodex } from "./stage-plugin.js";

const CONNECTED: KitOptions = { hooks: "none", footer: "none", installs: true };
const REVIEW = /Hooks need review/;
const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
const hooks = (kit: CodexKit) => read(hooksPath(kit.computer.codexHome));
const config = (kit: CodexKit) => read(configPath(kit.computer.codexHome))!;
const ours = (kit: CodexKit) => hooks(kit)?.match(/"server": "isoplan"/g)?.length ?? 0;
const ALL = Object.keys(HOOK_ENTRIES).length;
const waitFor = (is: () => unknown, ms = 30_000) => expect.poll(() => !!is(), { timeout: ms, interval: 250 }).toBe(true);

test.each([
  ["with a server each", false],
  ["that share Codex's background server", true],
])("five windows %s, opened at once, put one part in place together, and the next asks about it", async (_, background) => {
  const kit = await codexKit({ ...CONNECTED, codexFolder: "Codex's höme (work)", background });
  const windows = await Promise.all(Array.from({ length: 5 }, () => kit.open()));
  await waitFor(() => ours(kit) === ALL && config(kit).includes("status_line_provider"));
  await waitFor(() => kit.office.sent.some(({ type }) => type === "runner"), 60_000);
  expect(Object.values((JSON.parse(hooks(kit)!) as { hooks: Record<string, unknown[]> }).hooks).map((groups) => groups.length)).toEqual(Array<number>(ALL).fill(1));
  expect(config(kit).match(/status_line_provider/g)).toHaveLength(1);
  // Which Codex this is, for whoever has to run it while none is open.
  const codex = await readCodexRecord(kit.computer.claudeDir);
  expect(codex).toMatchObject({ home: kit.computer.codexHome, command: [expect.any(String)] });
  expect(execFileSync(codex!.command[0]!, ["--version"], { env: kit.computer.env, encoding: "utf8", windowsHide: true })).toMatch(/^codex/);
  // One app, for all of them.
  expect(new Set(kit.office.sent.filter(({ type }) => type === "runner").map((m) => JSON.stringify(m))).size).toBe(1);
  expect(withWindows(kit.processes())).toEqual([]);
  // There is no desktop app for the kit's computer to fetch.
  expect(kit.log().replace(/^.*desktop app.*$/gm, "")).not.toMatch(/couldn't|Error/);
  for (const window of windows) expect(await window.quit()).toBe(true);

  const next = await kit.open();
  await trustAll(next);
  await next.type("hello");
  await waitFor(() => kit.office.agents().size === 1);
});

/** A new version of the plugin comes to Codex's folder, as Codex itself installs one in the background. */
function update(kit: CodexKit): void {
  const market = path.join(kit.computer.root, "market");
  for (const folder of [".claude-plugin", ".codex-plugin"]) {
    const file = path.join(market, "packages", "mod", folder, "plugin.json");
    fs.writeFileSync(file, JSON.stringify({ ...(JSON.parse(fs.readFileSync(file, "utf8")) as object), version: "99.0.0" }, null, 2));
  }
  releaseForCodex(market);
  runCodex(kit.computer, "plugin", "add", "isoplan@isoplan");
}
const versionsHere = (kit: CodexKit) => fs.readdirSync(path.join(kit.computer.codexHome, "plugins", "cache", "isoplan", "isoplan"));

test("an update while a session is open: that one goes on, and the next has the new version with nothing to approve", async () => {
  const kit = await codexKit({ ...CONNECTED, footer: false });
  const first = await kit.open();
  await waitFor(() => ours(kit) === ALL);
  expect(await first.quit()).toBe(true);
  const open = await kit.open();
  await trustAll(open);
  await open.type("hello");
  await waitFor(() => kit.office.agents().size === 1, 60_000);
  const [hooksBefore, configBefore] = [hooks(kit), config(kit)];

  update(kit);
  expect(versionsHere(kit)).toContain("99.0.0");
  const heard = kit.office.sent.length;
  await open.type("are you still there?");
  await waitFor(() => kit.office.sent.length > heard);

  const next = await kit.open();
  await expect.poll(async () => (await runnerCopiedFrom(kit.computer.claudeDir))?.version, { timeout: 30_000 }).toBe("99.0.0");
  await next.type("hello from the new one");
  await waitFor(() => kit.office.agents().size === 2, 60_000);
  expect(next.text(true)).not.toMatch(REVIEW);
  expect(hooks(kit)).toBe(hooksBefore);
  // The person chose Codex's own footer, and keeps it.
  expect(config(kit)).toContain('status_line_provider = "default"');
  expect(configBefore).toContain('status_line_provider = "default"');

  // Nor does an open session keep Codex from removing the plugin, as a program in its folder does on Windows.
  runCodex(kit.computer, "plugin", "remove", "isoplan@isoplan");
  expect(fs.existsSync(path.join(kit.computer.codexHome, "plugins", "cache", "isoplan", "isoplan"))).toBe(false);
  await next.type("goodbye");
  await next.until(/goodbye[^]*Done\./);
});

/** Turns the plugin on or off in Codex's settings, as `/plugins` does. */
function turn(kit: CodexKit, isOn: boolean): void {
  const file = configPath(kit.computer.codexHome);
  fs.writeFileSync(file, config(kit).replace(/(\[plugins\."isoplan@isoplan"\]\s+enabled = )\w+/, `$1${isOn}`));
  expect(config(kit)).toContain(`enabled = ${isOn}`);
}

// Isoplan's app looks once a minute.
const A_LOOK = 100_000;

test("turned off and removed, its part goes by itself with others' as it was; back again there is nothing to approve", { timeout: 420_000 }, async () => {
  const kit = await codexKit({ ...CONNECTED, tables: '\n# mine\n[mcp_servers.docs]\ncommand = "docs"\nenabled = false\n' });
  const { codexHome, claudeDir } = kit.computer;
  const theirs = { hooks: [{ type: "command", command: "node -e 0" }] };
  fs.writeFileSync(hooksPath(codexHome), JSON.stringify({ hooks: { Stop: [theirs] } }, null, 2));
  const first = await kit.open();
  await trustAll(first);
  await waitFor(() => ours(kit) === ALL && config(kit).includes("status_line_provider"));
  expect(await first.quit()).toBe(true);
  const second = await kit.open();
  await trustAll(second);
  await second.type("hello");
  await waitFor(() => kit.office.agents().size === 1, 60_000);
  expect(await second.quit()).toBe(true);

  turn(kit, false);
  await waitFor(() => ours(kit) === 0 && !config(kit).includes("status_line_provider"), A_LOOK);
  expect(JSON.parse(hooks(kit)!)).toEqual({ hooks: { Stop: [theirs] } });
  const off = await kit.open();
  await off.type("without Isoplan");
  await off.until(/Done\./);
  expect(off.text(true)).not.toMatch(REVIEW);
  expect(kit.office.agents().size).toBe(1);
  expect(await off.quit()).toBe(true);

  turn(kit, true);
  const on = await kit.open();
  await waitFor(() => ours(kit) === ALL && config(kit).includes("status_line_provider"));
  expect(await on.quit()).toBe(true);
  const again = await kit.open();
  await again.type("with it again");
  await waitFor(() => kit.office.agents().size === 2, 60_000);
  expect(again.text(true)).not.toMatch(REVIEW);
  expect(await again.quit()).toBe(true);

  runCodex(kit.computer, "plugin", "remove", "isoplan@isoplan");
  // What is left in the end is only which offices the person had it report to, and the counts for their profile: its own script and records go last.
  const left = () => fs.readdirSync(path.join(claudeDir, "isoplan"));
  await expect.poll(left, { timeout: A_LOOK, interval: 200 }).toEqual(["config.json", "profile"]);
  expect(ours(kit)).toBe(0);
  expect(JSON.parse(hooks(kit)!)).toEqual({ hooks: { Stop: [theirs] } });
  expect(config(kit)).not.toContain("status_line_provider");
  expect(config(kit)).toContain('# mine\n[mcp_servers.docs]\ncommand = "docs"');
  expect(fs.readdirSync(codexHome).filter((name) => name.includes("before-isoplan"))).toEqual([]);

  runCodex(kit.computer, "plugin", "add", "isoplan@isoplan");
  const back = await kit.open();
  await waitFor(() => ours(kit) === ALL && config(kit).includes("status_line_provider"));
  await back.type("installed again");
  await back.until(/Done\./);
  expect(back.text(true)).not.toMatch(REVIEW);
});

test("without Node.js Codex opens all the same, and Isoplan's connect says what to install", async () => {
  const kit = await codexKit({ ...CONNECTED, isConnected: false });
  const { env } = kit.computer;
  for (const name of Object.keys(env)) if (name.toUpperCase() === "PATH") env[name] = env[name]!.split(path.delimiter).filter((folder) => !["node", "node.exe"].some((node) => fs.existsSync(path.join(folder, node)))).join(path.delimiter);
  kit.model.scripts.tools = [{ js: "text(ALL_TOOLS.map((t) => t.name).filter((name) => name.includes('isoplan')).join(' ') || 'none of them')" }];
  const codex = await kit.open();
  await codex.type("$isoplan:connect RUN:tools");
  await codex.until(/Done\./, { ms: 60_000 });
  expect(kit.model.toolOutputs().join()).toContain("none of them");
  expect(kit.model.wasTold("install Node.js from https://nodejs.org")).toBe(true);
});
