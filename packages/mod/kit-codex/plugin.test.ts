// What a real Codex takes from the plugin's folder, which Claude Code's half of the plugin is in too, and
// what becomes of Isoplan's commands typed into it.

import path from "node:path";
import { expect, test } from "vitest";
import { COMMANDS } from "../src/codex/prompt/for-isoplan.js";
import { HOOK_ENTRIES } from "../src/codex/hook-tool/hook-entries.js";
import { MODEL_TOOLS } from "../src/codex/tools/tools.js";
import type { CodexParts } from "../src/codex/parts.js";
import { openAppServer } from "./app-server.js";
import type { Approvals } from "./codex-home.js";
import { codexKit, isoplanToolStep } from "./kit.js";

test("Codex has Isoplan's skills, hooks and tools, and none of what is Claude Code's", async () => {
  const kit = await codexKit({}, { tools: [{ js: "text(ALL_TOOLS.map((t) => t.name).filter((name) => name.includes('isoplan')).join(' '))" }, { js: 'text(JSON.stringify(await tools.read_mcp_resource({ server: "isoplan", uri: "ui://isoplan/footer" })))' }] });
  const server = await openAppServer(kit.computer);
  try {
    const cwds = [kit.computer.repo];
    const skills = (await server.call<{ data: { skills: { name: string; path: string }[]; errors: unknown[] }[] }>("skills/list", { cwds })).data;
    expect(skills.flatMap((s) => s.errors)).toEqual([]);
    const ours = skills.flatMap((s) => s.skills).filter(({ path: file }) => file.includes(`${path.sep}isoplan${path.sep}`));
    expect(ours.map(({ name }) => name).sort()).toEqual(COMMANDS.map((name) => `isoplan:${name}`).sort());
    const hooks = (await server.call<{ data: { hooks: { eventName: string; trustStatus: string }[]; warnings: unknown[]; errors: unknown[] }[] }>("hooks/list", { cwds })).data;
    expect(hooks.flatMap((h) => [...h.warnings, ...h.errors])).toEqual([]);
    expect(hooks.flatMap((h) => h.hooks)).toHaveLength(Object.keys(HOOK_ENTRIES).length);
    expect(new Set(hooks.flatMap((h) => h.hooks).map((h) => h.trustStatus))).toEqual(new Set(["trusted"]));
  } finally {
    await server.close();
  }

  const codex = await kit.open();
  await codex.type("RUN:tools");
  await expect.poll(() => kit.model.toolOutputs().length, { timeout: 30_000 }).toBe(2);
  const [tools, footer] = kit.model.toolOutputs();
  // The hooks' tool and the footer's are Codex's own to call.
  expect(tools!.match(/mcp__isoplan__\w+/g)!.sort()).toEqual(MODEL_TOOLS.map((tool) => `mcp__isoplan__${tool({} as CodexParts).name}`).sort());
  // The model can read the footer's address, and is told nothing by it.
  expect(footer).toContain("shown to the person");
  expect(footer).not.toMatch(/Acme|GPT-6/);
  // No skill is offered to the model by itself.
  expect(JSON.stringify(kit.model.requests[0])).not.toContain("isoplan:handover");
});

test("a command Isoplan carries out itself uses no turn of the model's; handover goes to the model with its skill's text", async () => {
  const kit = await codexKit();
  const codex = await kit.open();
  await codex.until(/Isoplan/);
  await codex.type("$isoplan:people");
  await codex.until(/Blocked by hook\s+└ /);
  expect(kit.model.requests).toEqual([]);
  // Nor is the office told of a turn that never was.
  expect(kit.office.agents().size).toBe(0);
  await codex.type("$isoplan:handover Sam");
  await codex.until(/Done\./);
  expect(kit.model.wasTold("prepare_handover")).toBe(true);
  await expect.poll(() => kit.office.agents().size, { timeout: 30_000 }).toBe(1);
});

test.for<Approvals>(["on-request", "auto-review", "granular", "granular-without-menus"])("Isoplan's tools and hooks run without a question with approvals set to %s", async (approvals) => {
  const kit = await codexKit({ approvals, sandbox: "workspace-write" }, { tool: [isoplanToolStep("connect_office")] });
  const codex = await kit.open();
  await codex.type("RUN:tool");
  await codex.until(/Done\./, { ms: 40_000 });
  expect(kit.model.toolOutputs().join()).toContain("This computer is connected to Isoplan at Acme");
  await expect.poll(() => kit.office.agents().size, { timeout: 30_000 }).toBe(1);
});
