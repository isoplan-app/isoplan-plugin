// What becomes of Isoplan on a computer, for each way that Claude Code and one or two CODEX_HOMEs can have
// its plugin, or have had it. The rule, whatever the order things happened in:
//
//   - While an agent has the plugin, on or off, what they share stays. Its app runs while one has it on.
//   - Once none has it, everything goes, if the plugin is known to have been removed from one of them.
//   - A CODEX_HOME that isn't there any more, renamed or deleted with its project, neither keeps nor removes.

import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { codexOwnParts } from "../codex/install/own-parts.js";
import { startFromOutside } from "../wake/outside.js";
import { agentStates } from "./agents-set-up.js";
import { CLAUDE, computerWith, HOME } from "./uninstall-fixture.js";
import { uninstall, uninstallInBackground } from "./uninstall.js";

vi.setConfig({ testTimeout: 60_000, maxConcurrency: 16 });

const cases = CLAUDE.flatMap((claude) => [...HOME.map((a) => [a]), ...HOME.flatMap((a) => HOME.map((b) => [a, b]))].map((homes) => ({ claude, homes, title: `Claude Code ${claude}, Codex ${homes.join(" and ")}` })));

test.concurrent.each(cases)("$title", async ({ claude, homes }) => {
  const c = await computerWith(claude, homes);
  expect(c.all.map(({ is, home }) => is === "gone" || is === "away" || c.hasHooks(home))).not.toContain(false);
  for (let minute = 0; minute < 3; minute++) {
    if (claude === "removed") await c.prompt();
    await c.look();
  }
  const has = (...states: string[]) => homes.some((is) => states.includes(is));
  const isHeld = claude === "on" || claude === "off" || has("on", "off", "away");
  const isRemoved = claude === "removed" || has("removed");
  if (!isHeld && isRemoved) expect(c.files()).toEqual(["config.json"]);
  else {
    expect(c.files()).toEqual(expect.arrayContaining(["pairing.json", "runner", "wake.mjs"]));
    // Off in Claude Code, and in Codex no more, it is Claude Code's hook that stops it.
    if (claude !== "off" || has("off") || !has("removed")) expect(c.isStopped()).toBe(claude !== "on" && !has("on", "away"));
  }
  for (const { is, home, config } of c.all) {
    if (is === "gone" || is === "away") continue;
    expect({ is, hasHooks: c.hasHooks(home), hasFooter: fs.readFileSync(config, "utf8").includes("status_line_provider") }).toEqual({ is, hasHooks: is === "on", hasFooter: is === "on" });
  }
});

test("the folder deleted while its plugin's uninstall runs doesn't stop it", async () => {
  const c = await computerWith("never", ["removed"]);
  await uninstallInBackground(c.paths, {
    recheckMs: 0,
    ownParts: {
      codex: async (setUp) => {
        const changes = await codexOwnParts(c.claudeDir)(setUp);
        fs.rmSync(path.dirname(c.all[0]!.home), { recursive: true });
        return changes;
      },
    },
  });
  expect(c.files()).toEqual(["config.json"]);
});

// Codex isn't opened in between, which would record it anew.
test.each([
  ["came back while its uninstall ran, as in a slow update", async (c: Awaited<ReturnType<typeof computerWith>>, addAgain: () => void) => {
    await uninstallInBackground(c.paths, { recheckMs: 0, ownParts: { codex: async () => (addAgain(), []) } });
  }],
  ["was added again after its uninstall had failed", async (c: Awaited<ReturnType<typeof computerWith>>, addAgain: () => void) => {
    await uninstallInBackground(c.paths, { recheckMs: 0, ownParts: { codex: () => Promise.reject(new Error("no")) } });
    expect(await agentStates(c.paths)).toEqual({ codex: "uninstalled" });
    addAgain();
    await c.look();
    fs.rmSync(path.join(c.isoplan, "uninstall.json"));
  }],
] as const)("a plugin that %s isn't taken for removed as its folder is renamed later", async (_, comesBack) => {
  const c = await computerWith("never", ["removed"]);
  const { home, plugin } = c.all[0]!;
  await comesBack(c, () => c.write(path.join(plugin, "0.31.0", "plugin.json"), "{}"));
  expect(await agentStates(c.paths)).toEqual({ codex: "enabled" });
  fs.renameSync(path.dirname(home), `${path.dirname(home)}-moved`);
  expect(await agentStates(c.paths)).toEqual({ codex: "gone" });
  await c.look();
  expect(c.files()).toContain("pairing.json");
});

test("the install script's uninstall isn't held up by a folder that isn't there any more", async () => {
  const c = await computerWith("on", ["gone"]);
  await uninstall(c.paths, { optOut: true, ownParts: { codex: codexOwnParts(c.claudeDir) } });
  expect(c.files()).toEqual(["config.json", "wake.json"]);
});

test("turned off in Codex while the app wasn't running, Isoplan's hooks go at the next login", async () => {
  const c = await computerWith("never", ["off", "removed"]);
  const spawned: string[][] = [];
  expect(await startFromOutside({ paths: c.paths, spawn: (args) => void spawned.push(args) })).toBe("disabled");
  expect(spawned).toEqual([]);
  expect(c.all.map(({ home }) => c.hasHooks(home))).toEqual([false, false]);
  expect(c.files()).toContain("pairing.json");
});
