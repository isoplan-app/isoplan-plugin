// A new version of the plugin on GitHub while a computer has the one before, and what a test of its coming
// looks at: the versions Codex keeps, the one Isoplan's app is of, and what the screens say.

import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { hooksPath } from "../src/codex/install/own-parts.js";
import { runnerCopiedFrom } from "../src/install/runner-copy.js";
import { codexKit, trustAll, type CodexKit } from "./kit.js";
import type { Screen } from "./screen.js";
import { commitPlugin } from "./stage-plugin.js";

export const NEW = "99.0.0";
export const UPDATE = /close Codex and open it again to update/;
export const WARNING = /\d+ warnings?\b|could not update/;
export const versionsHere = (kit: CodexKit) => fs.readdirSync(path.join(kit.computer.codexHome, "plugins", "cache", "isoplan", "isoplan"));
export const appsVersion = async (kit: CodexKit) => (await runnerCopiedFrom(kit.computer.claudeDir))?.version;
/** Codex has fetched the marketplace as it started, and is done with it. */
const isFetched = (kit: CodexKit) => fs.existsSync(path.join(kit.computer.codexHome, ".tmp", "marketplaces", "isoplan", ".codex-marketplace-install.json"));

/** A new version of the plugin is on GitHub. */
export function publish(kit: CodexKit): void {
  const market = path.join(kit.computer.root, "market");
  for (const folder of [".claude-plugin", ".codex-plugin"]) {
    const file = path.join(market, "packages", "mod", folder, "plugin.json");
    fs.writeFileSync(file, JSON.stringify({ ...(JSON.parse(fs.readFileSync(file, "utf8")) as object), version: NEW }, null, 2));
  }
  // Its app is another one than that of the version before.
  fs.appendFileSync(path.join(market, "packages", "mod", "dist", "runner.js"), "\n// Of a newer version.\n");
  commitPlugin(kit.computer, market);
}

/** A computer whose first Codex has been opened and closed, and a session with a prompt in the next. */
export async function used(): Promise<{ kit: CodexKit; open: Screen }> {
  const kit = await codexKit({ hooks: "none", footer: "none", installs: true, background: true, fromGit: true });
  const first = await kit.open();
  await expect.poll(() => isFetched(kit) && fs.existsSync(hooksPath(kit.computer.codexHome)), { timeout: 60_000 }).toBe(true);
  await new Promise((r) => setTimeout(r, 1500));
  expect(first.text(true)).not.toMatch(WARNING);
  expect(await first.quit()).toBe(true);
  const open = await kit.open();
  await trustAll(open);
  await open.type("hello");
  await open.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  return { kit, open };
}

/** The next Codex: it runs the new version, with nothing to approve and nothing said. */
export async function hasUpdated(kit: CodexKit, sessions: number): Promise<void> {
  const next = await kit.open();
  await expect.poll(() => appsVersion(kit), { timeout: 30_000 }).toBe(NEW);
  await next.type("hello from the new one");
  await next.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  await expect.poll(() => kit.office.agents().size, { timeout: 30_000 }).toBe(sessions);
  expect(next.text(true)).not.toMatch(/Hooks need review/);
  expect(next.text(true)).not.toMatch(WARNING);
  expect(next.text()).not.toMatch(UPDATE);
}
