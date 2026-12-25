import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "rolldown";
import { expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { copiedFromPath, isNewerInPlace, pluginCopy, runnerCopiedFrom, runnerScriptPath } from "./runner-copy.js";
import { computer } from "./two-agents-fixture.js";

// Every start waits for its turn at the computer's files, which takes seconds on a busy computer.
vi.setConfig({ testTimeout: 30000 });

type Agent = "claude" | "codex";

test.each<[Agent, string, Agent, string]>([
  ["claude", "0.31.0", "codex", "0.30.4"],
  ["codex", "0.31.0", "claude", "0.30.4"],
  ["codex", "0.10.0", "claude", "0.9.9"],
  ["claude", "1.0.0", "codex", "1.0.0-beta.2"],
])("the newest version's runner is in place: %s's %s with %s's %s, whichever starts first", async (newer, high, older, low) => {
  for (const first of [newer, older]) {
    const c = computer();
    c[newer].install(high);
    c[older].install(low);
    const order = first === newer ? [newer, older, newer, older] : [older, newer, older, newer];
    for (const agent of order) await c[agent].start(agent === newer ? high : low);
    expect(c.inPlace()).toBe(`// ${newer === "claude" ? "claude-code" : "codex"} ${high}`);
    // Started once for each runner that came into place, and never again.
    expect(c.spawned).toHaveLength(first === newer ? 1 : 2);
  }
});

test("two copies of one version that differ never take turns: Claude Code's stays, and nothing starts again", async () => {
  for (const order of [["codex", "claude"], ["claude", "codex"]] as Agent[][]) {
    const c = computer();
    c.claude.install("0.31.0", "// built here");
    c.codex.install("0.31.0", "// built elsewhere");
    for (const agent of [...order, ...order, ...order]) await c[agent].start("0.31.0");
    expect(c.inPlace()).toBe("// built here");
    expect(c.spawned).toHaveLength(order[0] === "claude" ? 1 : 2);
  }
});

test("a copy rebuilt under the same version replaces its own", async () => {
  const c = computer();
  c.codex.install("0.31.0", "// first build");
  await c.codex.start("0.31.0");
  c.codex.install("0.31.0", "// second build");
  await c.codex.start("0.31.0");
  expect(c.inPlace()).toBe("// second build");
});

test.each<Agent>(["claude", "codex"])("going back to an older version puts the older runner back, with %s alone", async (agent) => {
  const c = computer();
  c[agent].install("0.31.0");
  await c[agent].start("0.31.0");
  c[agent].install("0.30.0");
  expect(await c[agent].start("0.30.0")).toBe("started");
  const mine = await pluginCopy(agent === "claude" ? "claude-code" : "codex", (agent === "claude" ? c.claude : c.codex).root("0.30.0"));
  expect(c.inPlace()).toBe(`// ${mine.agent} 0.30.0`);
  expect(fs.readFileSync(path.join(c.isoplan, "wake.mjs"), "utf8")).toContain(`${mine.agent} 0.30.0`);
  expect(await isNewerInPlace(c.claudeDir, mine)).toBe(false);
});

test("going back to an older version beside another agent's newer one leaves the newer one's", async () => {
  const c = computer();
  c.claude.install("0.31.0");
  c.codex.install("0.31.0");
  await c.codex.start("0.31.0");
  c.claude.install("0.30.0");
  await c.claude.start("0.30.0");
  expect(c.inPlace()).toBe("// codex 0.31.0");
  expect(await isNewerInPlace(c.claudeDir, await pluginCopy("claude-code", c.claude.root("0.30.0")))).toBe(true);
});

test("a runner put there by a version from before the record is replaced, whatever the record says", async () => {
  const c = computer();
  c.codex.install("0.31.0");
  await c.codex.start("0.31.0");
  // An older plugin of Claude Code's writes over it and knows nothing of the record.
  fs.writeFileSync(runnerScriptPath(c.claudeDir), "// much older code than that");
  expect(await runnerCopiedFrom(c.claudeDir)).toBeNull();
  c.claude.install("0.30.9");
  await c.claude.start("0.30.9");
  expect(c.inPlace()).toBe("// claude-code 0.30.9");
  fs.rmSync(copiedFromPath(c.claudeDir));
  await c.codex.start("0.31.0");
  expect(c.inPlace()).toBe("// codex 0.31.0");
});

test("a copy that is going as it is read leaves the runner in place whole", async () => {
  const c = computer();
  c.codex.install("0.30.0");
  await c.codex.start("0.30.0");
  c.codex.install("0.31.0");
  // An update removed part of the folder a session still runs from.
  fs.rmSync(path.join(c.codex.root("0.31.0"), "dist", "runner.js"));
  await c.codex.start("0.31.0");
  expect(c.log.at(-1)).toMatch(/^couldn't install Isoplan's files: ENOENT/);
  expect(await runnerCopiedFrom(c.claudeDir)).toEqual({ agent: "codex", version: "0.30.0" });
  expect(fs.readFileSync(path.join(c.isoplan, "runner", "app", "dist", "connect.mjs"), "utf8")).toContain("codex 0.30.0");
});

test("each agent's version is its own plugin.json's; Codex's copy without one of its own goes by Claude Code's", async () => {
  const root = tempRoot();
  const write = (folder: string, version: string) => (fs.mkdirSync(path.join(root, folder), { recursive: true }), fs.writeFileSync(path.join(root, folder, "plugin.json"), JSON.stringify({ version })));
  expect(await pluginCopy("codex", root)).toEqual({ agent: "codex", version: null });
  write(".claude-plugin", "0.1.0");
  expect(await pluginCopy("codex", root)).toEqual({ agent: "codex", version: "0.1.0" });
  write(".codex-plugin", "0.2.0");
  expect(await pluginCopy("codex", root)).toEqual({ agent: "codex", version: "0.2.0" });
  expect(await pluginCopy("claude-code", root)).toEqual({ agent: "claude-code", version: "0.1.0" });
});

test("two agents starting at the same moment, in processes of their own, leave the newest runner and both on record", async () => {
  const bundle = path.join(tempRoot(), "machine-start.mjs");
  await build({ cwd: modDir, platform: "node", logLevel: "silent", tsconfig: path.join(modDir, "tsconfig.json"), input: path.join(modDir, "src/install/machine-start.ts"), output: { file: bundle, format: "esm", codeSplitting: false } });
  for (let round = 0; round < 4; round++) {
    const c = computer();
    c.claude.install("0.30.0");
    c.codex.install("0.31.0");
    // Each process waits for the same moment, a little after both have loaded.
    const at = Date.now() + 700;
    const start = (call: string) =>
      new Promise<string>((resolve) => {
        const code = `const m = await import(${JSON.stringify(new URL(`file:///${bundle.replaceAll("\\", "/")}`).href)}); const o = { spawn() {}, log: (t) => console.log(t) }; await new Promise((r) => setTimeout(r, ${at} - Date.now())); await ${call}.installed;`;
        const child = spawn(process.execPath, ["--input-type=module", "-e", code], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, CLAUDE_CONFIG_DIR: c.claudeDir, ISOPLAN_NO_OS_REGISTRATION: "1" } });
        let said = "";
        child.stdout.on("data", (piece) => (said += piece));
        child.on("close", () => resolve(said));
      });
    const said = await Promise.all([
      start(`m.startMachine({ ...o, place: ${JSON.stringify(c.paths)}, here: ${JSON.stringify(path.join(c.paths.plugins, "cache", "isoplan", "isoplan", "0.30.0", "dist"))} })`),
      start(`m.startMachineFor({ ...o, agent: "codex", claudeDir: ${JSON.stringify(c.claudeDir)}, setUp: ${JSON.stringify(c.codex.setUp())}, root: ${JSON.stringify(c.codex.root("0.31.0"))} })`),
    ]);
    expect(said.join("")).not.toContain("couldn't");
    expect(c.inPlace()).toBe("// codex 0.31.0");
    expect(await runnerCopiedFrom(c.claudeDir)).toEqual({ agent: "codex", version: "0.31.0" });
    expect(c.wake().dataLayer).toContain("0.30.0");
    expect(c.files()).toContain("agents-set-up.json");
    expect(c.files()).not.toContain("install.lock");
  }
}, 60000);
