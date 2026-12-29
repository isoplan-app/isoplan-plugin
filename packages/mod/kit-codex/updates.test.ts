// The plugin from its marketplace on GitHub, as everyone has it: Codex fetches that again as its background
// server starts, or when the person asks for it (update-checks.test.ts: Isoplan's app asks every few hours),
// and puts what it finds in the plugin's folder, while sessions of Isoplan's are open. On Windows nobody can
// replace a folder that a program is in, or has a file of open.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { stopBackgroundServer } from "./background-server.js";
import { codexKit } from "./kit.js";
import type { Computer } from "./made-up-computer.js";
import { appsVersion, hasMerged, hasUpdated, merge, NEW, publish, UPDATE, used, versionsHere, WARNING } from "./new-version.js";
import { runCodex } from "./run-codex.js";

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

/** The commit that Codex has of the marketplace. */
const fetched = (computer: Computer) => (JSON.parse(fs.readFileSync(path.join(computer.codexHome, ".tmp", "marketplaces", "isoplan", ".codex-marketplace-install.json"), "utf8")) as { revision: string }).revision;
const newest = (computer: Computer) => computer.git("-C", path.join(computer.root, "market"), "rev-parse", "HEAD");

test("a merge that is no release: Codex fetches it while a session is open, and as its background server starts, and people keep the version they have; the release brings it", { timeout: 400_000 }, async () => {
  const { kit, open } = await used();
  const { computer } = kit;
  const had = versionsHere(kit);
  merge(kit);
  runCodex(computer, "plugin", "marketplace", "upgrade", "isoplan");
  expect(fetched(computer)).toBe(newest(computer));
  expect(versionsHere(kit)).toEqual(had);
  expect(hasMerged(kit)).toBe(false);

  const heard = kit.office.sent.length;
  await open.type("are you still there?");
  await expect.poll(() => kit.office.sent.length, { timeout: 30_000 }).toBeGreaterThan(heard);
  await open.until(/Isoplan\s+Acme ✓/, { ms: 30_000 });
  expect(open.text(true)).not.toMatch(WARNING);
  expect(open.text()).not.toMatch(UPDATE);

  expect(await open.quit()).toBe(true);
  merge(kit);
  stopBackgroundServer(computer);
  const next = await kit.open();
  await next.type("hello again");
  await next.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  await expect.poll(() => fetched(computer), { timeout: 60_000 }).toBe(newest(computer));
  await next.type("and once it has looked");
  await next.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  expect(versionsHere(kit)).toEqual(had);
  expect(hasMerged(kit)).toBe(false);
  expect(next.text(true)).not.toMatch(WARNING);
  expect(next.text()).not.toMatch(UPDATE);

  publish(kit);
  runCodex(computer, "plugin", "marketplace", "upgrade", "isoplan");
  expect(versionsHere(kit)).toContain(NEW);
  expect(hasMerged(kit)).toBe(true);
  await hasUpdated(kit, 3);
});

test("installed from before Codex had a marketplace file of its own: the next release reaches it as any other, with nothing to approve", { timeout: 300_000 }, async () => {
  const { kit, open } = await used({ installedBefore: true });
  expect(await open.quit()).toBe(true);
  publish(kit);
  runCodex(kit.computer, "plugin", "marketplace", "upgrade", "isoplan");
  expect(versionsHere(kit)).toEqual([NEW]);
  await hasUpdated(kit, 2);
  // And from then on it has what is released alone.
  merge(kit);
  runCodex(kit.computer, "plugin", "marketplace", "upgrade", "isoplan");
  expect(hasMerged(kit)).toBe(false);
});

test("whoever tries Isoplan before its release has what is on main, with the line the README gives, and what is released again without it", { timeout: 300_000 }, async () => {
  const kit = await codexKit({ fromGit: { answersInMs: 0 }, app: false });
  const codex = (...args: string[]) => runCodex(kit.computer, "plugin", ...args);
  merge(kit);
  codex("marketplace", "remove", "isoplan");
  codex("marketplace", "add", "isoplan-app/isoplan-plugin", "--sparse", ".claude-plugin", "--sparse", "packages/mod");
  codex("add", "isoplan@isoplan");
  expect(hasMerged(kit)).toBe(true);
  codex("marketplace", "remove", "isoplan");
  codex("marketplace", "add", "isoplan-app/isoplan-plugin");
  codex("add", "isoplan@isoplan");
  expect(hasMerged(kit)).toBe(false);
});

test("a new version comes while a session is open and nobody types: the session is reported from its app without another prompt", { timeout: 300_000 }, async () => {
  const kit = await codexKit({ installs: true, background: true, fromGit: true });
  // The app from before runs on beside the new version's. Where it reports the session by the time Codex has
  // fetched that, as it nearly always does, it holds it until it sees that its link has gone.
  await kit.app.start();
  publish(kit);
  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  await expect.poll(() => appsVersion(kit), { timeout: 60_000 }).toBe(NEW);
  // By then the new version's app has asked for the session, and been refused it or not.
  await new Promise((r) => setTimeout(r, 5000));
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
