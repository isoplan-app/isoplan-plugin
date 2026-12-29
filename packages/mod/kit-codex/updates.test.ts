// The plugin from its marketplace on GitHub, as everyone has it: Codex fetches that again as its background
// server starts, and puts what it finds in the plugin's folder, while sessions of Isoplan's are open. On
// Windows nobody can replace a folder that a program is in, or has a file of open.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { hooksPath } from "../src/codex/install/own-parts.js";
import { runnerCopiedFrom } from "../src/install/runner-copy.js";
import { stopBackgroundServer } from "./background-server.js";
import { codexKit, trustAll, type CodexKit } from "./kit.js";
import { runCodex } from "./run-codex.js";
import type { Screen } from "./screen.js";
import { commitPlugin } from "./stage-plugin.js";

const NEW = "99.0.0";
const UPDATE = /close Codex and open it again to update/;
const WARNING = /\d+ warnings?\b|could not update/;
const versionsHere = (kit: CodexKit) => fs.readdirSync(path.join(kit.computer.codexHome, "plugins", "cache", "isoplan", "isoplan"));
const appsVersion = async (kit: CodexKit) => (await runnerCopiedFrom(kit.computer.claudeDir))?.version;
/** Codex has fetched the marketplace as it started, and is done with it. */
const isFetched = (kit: CodexKit) => fs.existsSync(path.join(kit.computer.codexHome, ".tmp", "marketplaces", "isoplan", ".codex-marketplace-install.json"));

/** A new version of the plugin is on GitHub. */
function publish(kit: CodexKit): void {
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
async function used(): Promise<{ kit: CodexKit; open: Screen }> {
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
async function hasUpdated(kit: CodexKit, sessions: number): Promise<void> {
  const next = await kit.open();
  await expect.poll(() => appsVersion(kit), { timeout: 30_000 }).toBe(NEW);
  await next.type("hello from the new one");
  await next.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  await expect.poll(() => kit.office.agents().size, { timeout: 30_000 }).toBe(sessions);
  expect(next.text(true)).not.toMatch(/Hooks need review/);
  expect(next.text(true)).not.toMatch(WARNING);
  expect(next.text()).not.toMatch(UPDATE);
}

test("updated by hand while sessions are open: they go on and say how to get it, and the next has it", { timeout: 300_000 }, async () => {
  const { kit, open } = await used();
  const quiet = await kit.open();
  await quiet.until(/Isoplan\s+Acme ready/, { ms: 30_000 });
  publish(kit);
  runCodex(kit.computer, "plugin", "marketplace", "upgrade", "isoplan");
  expect(versionsHere(kit)).toContain(NEW);

  await open.until(UPDATE, { ms: 30_000 });
  await quiet.until(UPDATE, { ms: 30_000 });
  const heard = kit.office.sent.length;
  await open.type("are you still there?");
  await expect.poll(() => kit.office.sent.length, { timeout: 30_000 }).toBeGreaterThan(heard);
  await hasUpdated(kit, 2);
});

test("a new version comes while a session is open and nobody types: its app reports the session as soon as the one from before has let go of it", { timeout: 300_000 }, async () => {
  const kit = await codexKit({ installs: true, background: true, fromGit: true });
  // The app from before runs on beside the new version's, and holds the session until it sees that its link has gone.
  await kit.app.start();
  publish(kit);
  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  const reports = () => fs.readFileSync(path.join(kit.computer.claudeDir, "isoplan", "logs", `${kit.app.sessions()[0]}.log`), "utf8");
  await expect.poll(reports, { timeout: 60_000 }).toContain("already reports this session");
  await codex.until(/Isoplan\s+Acme ready/, { ms: 10_000 });
  await codex.until(/Isoplan\s+Acme ✓/, { ms: 30_000 });
  expect(kit.model.requests).toHaveLength(1);
});

test("a new version comes as Codex's background server starts, and the session that is open by then goes on with it", { timeout: 300_000 }, async () => {
  const { kit, open } = await used();
  expect(await open.quit()).toBe(true);
  publish(kit);
  // As after the computer was started again.
  stopBackgroundServer(kit.computer);
  const during = await kit.open();
  await during.type("hello again");
  await during.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  await expect.poll(() => versionsHere(kit), { timeout: 60_000 }).toContain(NEW);
  await during.type("and with the new version");
  // Codex starts the session's servers again, from the new version.
  await expect.poll(() => appsVersion(kit), { timeout: 30_000 }).toBe(NEW);
  await during.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  expect(during.text(true)).not.toMatch(WARNING);
  expect(during.text()).not.toMatch(UPDATE);
  await hasUpdated(kit, 3);
});
