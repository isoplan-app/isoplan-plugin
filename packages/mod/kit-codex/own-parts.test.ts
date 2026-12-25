// Isoplan's hooks and footer in the files people have, as a real Codex reads them: it takes each file
// before, with and after Isoplan's part, with everything else in it as it was, and what the person let
// other tools' hooks do stays so. No session is opened, so nothing of the files themselves is run.

import fs from "node:fs";
import path from "node:path";
import { describe, expect, onTestFinished, test } from "vitest";
import { hooksPath, configPath, putOwnPartsIn, recordCodex, takeOwnPartsOut } from "../src/codex/install/own-parts.js";
import { HOOKS_FILES } from "../src/codex/install/hooks-files-fixture.js";
import { ourPlaces } from "../src/codex/install/hooks-text.js";
import { HOOK_ENTRIES } from "../src/codex/hook-tool/hook-entries.js";
import { before, TOML_FILES } from "../src/install/toml-files-fixture.js";
import versions from "./tested-with.json" with { type: "json" };
import { openAppServer } from "./app-server.js";
import { trustHooks } from "./codex-home.js";
import { makeComputer } from "./made-up-computer.js";

interface Hook {
  key: string;
  server?: string;
  command?: string;
  trustStatus: string;
}

/** A computer whose Codex has the plugin's folder and these two files, and what Codex makes of them. */
function computerWith(files: { config?: string; hooks?: string }) {
  const computer = makeComputer();
  onTestFinished(() => fs.promises.rm(computer.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const { claudeDir, codexHome: home } = computer;
  const plugin = path.join(home, "plugins", "cache", "isoplan", "isoplan");
  fs.mkdirSync(plugin, { recursive: true });
  if (files.config !== undefined) fs.writeFileSync(configPath(home), files.config);
  if (files.hooks !== undefined) fs.writeFileSync(hooksPath(home), files.hooks);
  const text = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
  const setUp = { home, plugin };
  return {
    hooksFile: hooksPath(home),
    config: () => text(configPath(home)),
    hooks: () => text(hooksPath(home)),
    trust: () => trustHooks(computer),
    async put() {
      await recordCodex(claudeDir, setUp, versions.codex);
      return putOwnPartsIn(claudeDir, setUp, { lookAgainMs: 0 });
    },
    out: () => takeOwnPartsOut(claudeDir, home),
    /** What Codex reads: its settings but for what it keeps of hooks, whose footer is asked for, and every hook. */
    async read() {
      const codex = await openAppServer(computer);
      try {
        const { config } = await codex.call<{ config: Record<string, unknown> }>("config/read", { includeLayers: false, cwd: computer.repo });
        const { data } = await codex.call<{ data: { hooks: Hook[]; warnings: unknown[]; errors: unknown[] }[] }>("hooks/list", { cwds: [computer.repo] });
        const { status_line_provider: footer, ...tui } = (config.tui ?? {}) as Record<string, unknown>;
        const hooks = data.flatMap((d) => d.hooks);
        const mine = (hook: Hook) => hook.server === "isoplan";
        return {
          settings: { ...config, tui, hooks: null },
          footer: footer ?? null,
          problems: data.flatMap((d) => [...d.warnings, ...d.errors]),
          others: hooks.filter((hook) => !mine(hook)).map(({ key, trustStatus }) => `${key.slice(home.length)} ${trustStatus}`),
          ours: hooks.filter(mine).map(({ key }) => key.slice(hooksPath(home).length + 1)).sort(),
          ourTrust: [...new Set(hooks.filter(mine).map((hook) => hook.trustStatus))],
        };
      } finally {
        await codex.close();
      }
    },
  };
}
const FOOTER = { server: "isoplan", tool: "footer" };
const crlf = (text: string) => text.replaceAll("\n", "\r\n");

describe.each(Object.entries(TOML_FILES))("config.toml: %s", (_, file) => {
  test.each([["\\n", before(file)], ["\\r\\n and a byte order mark", `\uFEFF${crlf(before(file))}`]])("with %s", async (__, config) => {
    const c = computerWith({ config });
    const was = await c.read();
    expect(was).toMatchObject({ footer: null, problems: [], ours: [] });
    // Where nothing was said of the terminal's look, Codex lists all it does by itself once the footer is.
    const tui = Object.keys(was.settings.tui).length ? was.settings.tui : expect.anything();
    expect((await c.put()).problems).toEqual([]);
    expect(await c.read()).toEqual({ ...was, settings: { ...was.settings, tui }, footer: FOOTER, ours: ourPlaces(c.hooks()!).sort(), ourTrust: ["untrusted"] });
    await c.out();
    expect(c.config()).toBe(config);
    expect(await c.read()).toEqual(was);
  });
});

describe.each(Object.entries(HOOKS_FILES))("hooks.json: %s", (_, file) => {
  test.each([["\\n", file], ["\\r\\n", crlf(file)]])("with %s", async (__, hooks) => {
    const c = computerWith({ hooks, config: 'model = "gpt-6-sol"\n' });
    await c.trust();
    const was = await c.read();
    expect([was.problems, was.others.filter((hook) => !hook.endsWith(" trusted"))]).toEqual([[], []]);

    await c.put();
    const ours = ourPlaces(c.hooks()!).sort();
    expect(ours).toHaveLength(Object.keys(HOOK_ENTRIES).length);
    expect(await c.read()).toMatchObject({ others: was.others, problems: was.problems, ours, ourTrust: ["untrusted"] });
    // The one question, and none after it: an update of the plugin puts the same in, which changes nothing.
    await c.trust();
    const approved = [c.config(), c.hooks()];
    expect(await c.put()).toMatchObject({ isNew: false, changes: [] });
    expect([c.config(), c.hooks()]).toEqual(approved);
    expect(await c.read()).toMatchObject({ others: was.others, ours, ourTrust: ["trusted"] });

    await c.out();
    expect(await c.read()).toMatchObject({ others: was.others, problems: was.problems, ours: [], footer: null });
    // Installed again, they are where they were.
    await c.put();
    expect(await c.read()).toMatchObject({ others: was.others, ours, ourTrust: ["trusted"], footer: FOOTER });
  });
});

test("another tool's hooks that came after Isoplan's stay approved while it goes and comes back", async () => {
  const c = computerWith({ config: '[tui]\ntheme = "dracula"\n' });
  await c.put();
  const file = JSON.parse(c.hooks()!) as { hooks: Record<string, unknown[]> };
  for (const groups of Object.values(file.hooks)) groups.push({ hooks: [{ type: "command", command: "tool" }] });
  fs.writeFileSync(c.hooksFile, JSON.stringify(file));
  await c.trust();
  const was = await c.read();
  expect(was).toMatchObject({ ourTrust: ["trusted"], problems: [] });
  expect(was.others).toHaveLength(Object.keys(HOOK_ENTRIES).length);
  expect(was.others.join()).not.toContain("untrusted");
  await c.out();
  expect(c.hooks()).toContain('"hooks":[]');
  expect(await c.read()).toEqual({ ...was, footer: null, ours: [], ourTrust: [] });
  await c.put();
  expect(await c.read()).toEqual(was);
});
