// A new version of the plugin on GitHub while a computer has the one before, and what a test of its coming
// looks at: the versions Codex keeps, the one Isoplan's app is of, and what the screens say.

import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { hooksPath } from "../src/codex/install/own-parts.js";
import { runnerCopiedFrom } from "../src/install/runner-copy.js";
import { codexKit, trustAll, type CodexKit, type KitOptions } from "./kit.js";
import type { Screen } from "./screen.js";
import { commitPlugin, releaseForCodex } from "./stage-plugin.js";

export const NEW = "99.0.0";
export const UPDATE = /\(v99\.0\.0 installed, close Codex and open it again to enable it\)/;
export const WARNING = /\d+ warnings?\b|could not update/;
/** The plugin's folder in Codex, with a folder for each version in it. */
export const pluginHere = (kit: Pick<CodexKit, "computer">) => path.join(kit.computer.codexHome, "plugins", "cache", "isoplan", "isoplan");
export const versionsHere = (kit: Pick<CodexKit, "computer">) => fs.readdirSync(pluginHere(kit));
export const appsVersion = async (kit: CodexKit) => (await runnerCopiedFrom(kit.computer.claudeDir))?.version;
/** Codex has fetched the marketplace as it started, and is done with it. */
const isFetched = (kit: CodexKit) => fs.existsSync(path.join(kit.computer.codexHome, ".tmp", "marketplaces", "isoplan", ".codex-marketplace-install.json"));

const marketOf = (kit: Pick<CodexKit, "computer">) => path.join(kit.computer.root, "market");
const ofPlugin = (kit: Pick<CodexKit, "computer">, ...file: string[]) => path.join(marketOf(kit), "packages", "mod", ...file);

const MERGED = "// Merged, and not released.";
/** A change of the plugin is on main on GitHub, and no new version. */
export function merge(kit: Pick<CodexKit, "computer">): void {
  fs.appendFileSync(ofPlugin(kit, "dist", "codex.js"), `\n${MERGED}\n`);
  commitPlugin(kit.computer, marketOf(kit));
}
/** Whether Codex here has a change that was merged. */
export const hasMerged = (kit: Pick<CodexKit, "computer">) =>
  versionsHere(kit).some((version) => fs.readFileSync(path.join(pluginHere(kit), version, "dist", "codex.js"), "utf8").includes(MERGED));

/** A new version of the plugin is released, with all that was merged before it. */
export function publish(kit: Pick<CodexKit, "computer">): void {
  for (const folder of [".claude-plugin", ".codex-plugin"]) {
    const file = ofPlugin(kit, folder, "plugin.json");
    fs.writeFileSync(file, JSON.stringify({ ...(JSON.parse(fs.readFileSync(file, "utf8")) as object), version: NEW }, null, 2));
  }
  // Its app is another one than that of the version before.
  fs.appendFileSync(ofPlugin(kit, "dist", "runner.js"), "\n// Of a newer version.\n");
  releaseForCodex(marketOf(kit));
  commitPlugin(kit.computer, marketOf(kit));
}

/** A computer whose first Codex has been opened and closed, and a session with a prompt in the next. */
export async function used(o: KitOptions = {}): Promise<{ kit: CodexKit; open: Screen }> {
  const kit = await codexKit({ hooks: "none", footer: "none", installs: true, background: true, fromGit: true, ...o });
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
