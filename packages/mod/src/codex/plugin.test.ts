// The Codex half of the plugin's folder: what Codex reads of it, and that Claude Code finds none of it.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "vitest";
import { modDir } from "../data-layer/fixture.js";
import { footerTool } from "./footer/footer.js";
import { HOOK_ENTRIES, HOOK_TOOL, SERVER } from "./hook-tool/hook-entries.js";
import { COMMANDS } from "./prompt/for-isoplan.js";
import { WAITING_TOOL } from "./menus/waiting-answer.js";
import type { CodexParts } from "./parts.js";
import { MODEL_TOOLS } from "./tools/tools.js";

const read = (file: string) => fs.readFileSync(path.join(modDir, file), "utf8").replaceAll("\r\n", "\n");
const json = (file: string) => JSON.parse(read(file)) as Record<string, any>;

test("both agents' plugins have one version: they share the app, and the newer one's stays", () => {
  expect(json(".codex-plugin/plugin.json").version).toBe(json(".claude-plugin/plugin.json").version);
});

test("nothing for Codex is where Claude Code looks by itself, and Codex is told to take none of Claude Code's", () => {
  for (const found of ["skills", ".mcp.json", "agents", "hooks.json"]) expect(fs.existsSync(path.join(modDir, found)), found).toBe(false);
  const manifest = json(".codex-plugin/plugin.json");
  // Said outright, or Codex would take commands/ and hooks/hooks.json from the plugin's folder.
  expect(manifest).toMatchObject({ commands: [], hooks: {}, skills: "./codex/skills", mcpServers: "./codex/mcp.json" });
});

test("every tool runs without asking: codex/mcp.json approves each one by name, and no other", () => {
  const { mcpServers } = json("codex/mcp.json");
  const { tools, tool_timeout_sec: timeout, required } = mcpServers[SERVER];
  const names = [HOOK_TOOL, footerTool.name, WAITING_TOOL, ...MODEL_TOOLS.map((tool) => tool({} as CodexParts).name)];
  expect(tools).toEqual(Object.fromEntries(names.map((name) => [name, { approval_mode: "approve" }])));
  // Codex wouldn't open at all if a required server failed.
  expect(required).toBeUndefined();
  // connect_office waits five minutes for the person, and hand_over for two minutes of git more than once.
  expect(timeout).toBeGreaterThan(330);
});

test("a second server without a tool of its own is run as the first is: Codex starts it with every session", () => {
  const { mcpServers } = json("codex/mcp.json");
  expect(Object.keys(mcpServers)).toEqual([SERVER, "isoplan-start"]);
  const { args, ...rest } = mcpServers["isoplan-start"];
  expect(args).toEqual(["./dist/codex-start.js"]);
  const { command, cwd, env_vars } = mcpServers[SERVER];
  // It may start Isoplan's app too, which has to find the same things then. And as with the first, Codex wouldn't open if a required one failed.
  expect(rest).toEqual({ command, cwd, env_vars });
});

test("each command is a skill the model isn't offered, written from its text by the build", async () => {
  const { codexSkills } = (await import(pathToFileURL(path.join(modDir, "build-codex-skills.mjs")).href)) as { codexSkills(): Record<string, string> };
  const written = codexSkills();
  expect(Object.keys(written).filter((file) => file.endsWith("SKILL.md")).sort()).toEqual([...COMMANDS].sort().map((name) => `${name}/SKILL.md`));
  for (const [file, text] of Object.entries(written)) expect(read(`codex/skills/${file}`), file).toBe(text);
  for (const name of COMMANDS) expect(written[`${name}/agents/openai.yaml`]).toContain("allow_implicit_invocation: false");
});

test("what each command does is read whole in Codex's own list of them, on a window of 120 columns", () => {
  // The room beside the longest name in it, "settings (isoplan)", and Codex's own mark of a skill.
  for (const name of COMMANDS) expect(JSON.parse(/^description: (.+)$/m.exec(read(`codex/skills/${name}/SKILL.md`))![1]!).length, name).toBeLessThanOrEqual(90);
});

test("a hook never stops the agent, and only the prompt's waits for a person", () => {
  for (const [event, entry] of Object.entries(HOOK_ENTRIES)) {
    expect(entry).not.toHaveProperty("onFailure");
    expect(entry.timeout, event).toBe(event === "UserPromptSubmit" ? 86400 : event === "Interrupt" ? 1 : 10);
    expect(entry.input).toMatchObject({ hook_event_name: "${hook_event_name}", session_id: "${session_id}" });
  }
});
