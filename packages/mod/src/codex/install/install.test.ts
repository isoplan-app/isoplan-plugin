import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { loadConfig } from "../../data-layer/config.js";
import { modDir } from "../../data-layer/fixture.js";
import { nodeIo } from "../../data-layer/io.js";
import { agentStates } from "../../install/agents-set-up.js";
import type { MachineStarted, OtherMachineStart } from "../../install/machine-start.js";
import { installMachinePart } from "../../install/machine-part.js";
import { computer } from "../../install/two-agents-fixture.js";
import type { CodexParts } from "../parts.js";
import { readPluginFiles } from "../plugin-files.js";
import { createThreads } from "../thread/thread.js";
import { ourPlaces } from "./hooks-text.js";
import { installFromCodex, type Installed } from "./install.js";
import { hooksPath } from "./own-parts.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const CLIENT = { version: "0.180.0", isSessions: true, showsForms: true };
const until = async (is: () => boolean) => {
  for (const end = Date.now() + 10000; !is(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() > end) throw new Error("it never came");
};

function codexWindow(c: ReturnType<typeof computer>) {
  const log: string[] = [];
  const told: Partial<Installed>[] = [];
  const known: Partial<Installed> = {};
  const plugin = readPluginFiles(c.codex.root("0.31.0"));
  const threads = createThreads(() => known);
  const parts: CodexParts = {
    claudeDir: c.claudeDir,
    codexHome: c.codexHome,
    plugin,
    config: async () => ({ ...(await loadConfig(plugin.over(nodeIo()), path.join(modDir, "config.json"), path.join(c.isoplan, "config.json"))), runnerRetrySeconds: 0.02 }),
    threads,
    askApp: () => Promise.reject(new Error("not asked")),
    log: (text) => void log.push(text),
  };
  const started: OtherMachineStart[] = [];
  const startMachine = (start: OtherMachineStart): MachineStarted => {
    started.push(start);
    const installed = installMachinePart({ claudeDir: start.claudeDir, agent: start.agent, setUp: start.setUp, root: start.root }).then(() => {});
    return { installed, started: installed.then(() => "running" as const), app: Promise.resolve() };
  };
  const found = (part: Partial<Installed>) => {
    told.push(part);
    Object.assign(known, part);
    for (const { shown } of threads.all()) Object.assign(shown, part);
  };
  const program = path.join(c.root, "codex.exe");
  return {
    log,
    told,
    started,
    open: (codex = CLIENT) => installFromCodex(parts, { codex, found, startMachine, findCodex: async () => ({ command: [program], home: c.codexHome }) }),
  };
}
const connect = (c: ReturnType<typeof computer>) => c.write(path.join(c.isoplan, "config.json"), JSON.stringify({ servers: [{ label: "Team", server: "wss://office.team.com/data-layer" }] }));
const places = (c: ReturnType<typeof computer>) => (fs.existsSync(hooksPath(c.codexHome)) ? ourPlaces(fs.readFileSync(hooksPath(c.codexHome), "utf8")) : []);

test("opened with no office: the computer's part goes in, and Codex's own only once one is connected", async () => {
  const c = computer();
  c.codex.install("0.31.0");
  const w = codexWindow(c);
  await w.open();
  expect(w.started).toMatchObject([{ agent: "codex", claudeDir: c.claudeDir, setUp: c.codex.setUp(), root: c.codex.root("0.31.0") }]);
  expect(await agentStates(c.paths)).toEqual({ codex: "enabled" });
  await until(() => w.told.length > 0);
  await new Promise((r) => setTimeout(r, 200));
  expect(w.told).toEqual([{ hooks: "missing" }]);
  expect(fs.readdirSync(c.codexHome)).toEqual(["plugins"]);

  connect(c);
  await until(() => w.told.length > 1);
  expect(w.told[1]).toEqual({ hooks: "not-approved" });
  expect(places(c)).not.toEqual([]);
  // Nothing of Claude Code's was made.
  expect(fs.readdirSync(c.claudeDir)).toEqual(["isoplan"]);
});

test("hooks put in as this Codex opened wait for the next one, and hooks that were there are nothing to tell", async () => {
  const c = computer();
  c.codex.install("0.31.0");
  connect(c);
  const first = codexWindow(c);
  await first.open();
  await until(() => first.told.length > 0);
  expect(first.told).toEqual([{ hooks: "not-approved" }]);

  const second = codexWindow(c);
  await second.open();
  await new Promise((r) => setTimeout(r, 300));
  expect(second.told).toEqual([]);
});

test("a window that opened with the hooks there needs no new one once an office is connected", async () => {
  const c = computer();
  c.codex.install("0.31.0");
  connect(c);
  const first = codexWindow(c);
  await first.open();
  await until(() => first.told.length > 0);

  fs.rmSync(path.join(c.isoplan, "config.json"));
  const second = codexWindow(c);
  await second.open();
  await new Promise((r) => setTimeout(r, 200));
  connect(c);
  await new Promise((r) => setTimeout(r, 300));
  expect(second.told).toEqual([]);
});

test("the plugin's folder gone in an update meanwhile doesn't keep an open window from finishing", async () => {
  const c = computer();
  c.codex.install("0.31.0");
  const w = codexWindow(c);
  await w.open();
  await until(() => w.told.length > 0);
  c.codex.install("0.32.0");
  connect(c);
  await until(() => w.told.length > 1);
  expect(places(c)).not.toEqual([]);
  // Uninstalled before an office was connected, it puts nothing in.
  const gone = computer();
  gone.codex.install("0.31.0");
  const last = codexWindow(gone);
  await last.open();
  await until(() => last.told.length > 0);
  gone.codex.uninstall();
  connect(gone);
  await until(() => last.told.length > 1);
  expect(last.told).toEqual([{ hooks: "missing" }, { hooks: "missing" }]);
  expect(fs.existsSync(hooksPath(gone.codexHome))).toBe(false);
});

test.each(["0.177.4", null])("a Codex that is too old, %s, gets nothing at all, and says why", async (version) => {
  const c = computer();
  c.codex.install("0.31.0");
  connect(c);
  const w = codexWindow(c);
  await w.open({ ...CLIENT, version: version as string });
  expect(w.told).toEqual([{ codexTooOld: version ?? "unknown" }]);
  expect(w.started).toEqual([]);
  expect(w.log[0]).toContain("needs Codex 0.178.0 or newer");
  expect(fs.readdirSync(c.codexHome)).toEqual(["plugins"]);
  expect(c.files()).toEqual(["config.json"]);
});
