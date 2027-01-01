// Isoplan's app looks for a newer version of the plugin every few hours with Codex's own command
// (src/update/codex-check.ts), here every few seconds: while sessions are open, whose Codex looked for one
// long ago, and while there is none.

import { createHash } from "node:crypto";
import fs from "node:fs";
import { createServer, type AddressInfo, type Socket } from "node:net";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { recordCodexFiles } from "../src/codex/install/files-record.js";
import { footerIn } from "../src/codex/install/footer-text.js";
import { hooksPath } from "../src/codex/install/own-parts.js";
import { addAnotherPlugin } from "./another-plugin.js";
import { isoplanApp } from "./isoplan-app.js";
import { codexKit, sleep, type CodexKit } from "./kit.js";
import type { Computer } from "./made-up-computer.js";
import { appsVersion, hasMerged, hasUpdated, merge, NEW, pluginHere, publish, UPDATE, used, versionsHere, WARNING } from "./new-version.js";
import { processesHere } from "./processes.js";
import { runCodex } from "./run-codex.js";
import { onGitHub, unreachable } from "./stage-plugin.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

/**
 * A check is due whenever the app looks, which is once a minute. `ownSeconds` is how long a Codex that has
 * started is left to look itself: any on this real computer, another test's too, so it is next to nothing here.
 */
function checkOften({ computer }: Pick<CodexKit, "computer">, ownSeconds = 0.001): void {
  const file = path.join(computer.claudeDir, "isoplan", "config.json");
  fs.writeFileSync(file, JSON.stringify({ ...(JSON.parse(fs.readFileSync(file, "utf8")) as object), updateCheckHours: 0.005, codexOwnUpdateCheckSeconds: ownSeconds }));
}
const NEXT_LOOK = { timeout: 90_000 };
const checks = (kit: Pick<CodexKit, "app">) => kit.app.log().split("\n").filter((line) => line.includes("update check: codex"));

/** Every file under `home`, with what is in it. */
function filesOf(home: string): Map<string, string> {
  const files = fs.readdirSync(home, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
  return new Map(files.map((file) => [path.relative(home, file).replaceAll("\\", "/"), createHash("sha1").update(fs.readFileSync(file)).digest("hex")]));
}
/** The files that are new, gone or changed; git names its packs anew with each clone. */
const changed = (before: Map<string, string>, after: Map<string, string>) =>
  [...new Set([...new Set([...before.keys(), ...after.keys()])].filter((file) => before.get(file) !== after.get(file)).map((file) => file.replace(/pack-[0-9a-f]+\./, "pack.")))].sort();

test("while sessions are open: a check that fails shows them nothing, and once one finds a new version they say how to get it, and the next Codex has it", { timeout: 400_000 }, async () => {
  const { kit, open } = await used();
  const quiet = await kit.open();
  await quiet.until(/Isoplan\s+Acme ready/, { ms: 30_000 });
  // As the app has it on a person's computer: git's settings are in the home folder there.
  fs.copyFileSync(kit.computer.env.GIT_CONFIG_GLOBAL!, path.join(kit.computer.env.HOME!, ".gitconfig"));
  publish(kit);
  const reach = unreachable(path.join(kit.computer.root, "market"));
  checkOften(kit);
  await expect.poll(() => checks(kit), NEXT_LOOK).toEqual([expect.stringMatching(/upgrade isoplan, for .*: failed with exit code 1: .*Could not resolve host: github\.com/)]);
  expect(versionsHere(kit)).not.toContain(NEW);
  for (const screen of [open, quiet]) {
    expect(screen.text(true)).not.toMatch(WARNING);
    expect(screen.text()).not.toMatch(UPDATE);
  }

  reach();
  await expect.poll(() => checks(kit).at(-1), NEXT_LOOK).toMatch(/Upgraded marketplace `isoplan`/);
  expect(versionsHere(kit)).toContain(NEW);
  await open.until(UPDATE, { ms: 30_000 });
  await quiet.until(UPDATE, { ms: 30_000 });
  const heard = kit.office.sent.length;
  await open.type("are you still there?");
  await expect.poll(() => kit.office.sent.length, { timeout: 30_000 }).toBeGreaterThan(heard);
  await hasUpdated(kit, 2);
  for (const screen of [open, quiet]) expect(screen.text(true)).not.toMatch(WARNING);
});

/** What the plugin keeps on the computer once it has been opened in Codex. */
async function hasBeenOpened(computer: Computer): Promise<void> {
  await tellWhereCodexIs(computer);
  await recordCodexFiles(computer.claudeDir, computer.codexHome, { plugin: path.join(computer.codexHome, "plugins", "cache", "isoplan", "isoplan"), codex: null, isFooterSettled: true });
}

test("with no Codex open: it changes what Codex's own command changes and no more, and the next Codex has nothing to approve", { timeout: 400_000 }, async () => {
  const kit = await codexKit({ fromGit: { answersInMs: 0 }, app: false });
  const { computer } = kit;
  const publishOther = addAnotherPlugin(computer);
  await hasBeenOpened(computer);
  publish(kit);
  publishOther("2.0.0");
  const settings = () => [path.join(computer.codexHome, "config.toml"), hooksPath(computer.codexHome)].map((file) => fs.readFileSync(file, "utf8"));
  const [before, wereSettings] = [filesOf(computer.codexHome), settings()];

  // The same by hand, on a copy of all that.
  const copy = path.join(computer.root, "copy");
  fs.cpSync(computer.codexHome, copy, { recursive: true });
  runCodex({ ...computer, env: { ...computer.env, CODEX_HOME: copy } }, "plugin", "marketplace", "upgrade", "isoplan");
  const byHand = changed(before, filesOf(copy));

  checkOften(kit);
  await kit.app.start();
  await expect.poll(() => checks(kit).length, NEXT_LOOK).toBeGreaterThan(0);
  expect(checks(kit)[0]).toMatch(/Upgraded marketplace `isoplan`/);
  const byIsoplan = changed(before, filesOf(computer.codexHome));
  expect(byIsoplan).toEqual(byHand);
  expect(byIsoplan.filter((file) => !/^(\.tmp\/marketplaces|plugins\/cache)\/isoplan\//.test(file))).toEqual([]);
  expect(settings()).toEqual(wereSettings);
  expect(versionsHere(kit)).toEqual([NEW]);
  expect(fs.readdirSync(path.join(computer.codexHome, "plugins", "cache", "tools", "tidy"))).toEqual(["1.0.0"]);

  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  expect(codex.text(true)).not.toMatch(/Hooks need review/);
  expect(codex.text()).not.toMatch(UPDATE);
});

test("a merge that is no release: a check fetches it, and leaves the plugin as it was", { timeout: 300_000 }, async () => {
  const kit = await codexKit({ fromGit: { answersInMs: 0 }, app: false });
  await hasBeenOpened(kit.computer);
  merge(kit);
  const before = filesOf(pluginHere(kit));
  checkOften(kit);
  await kit.app.start();
  await expect.poll(() => checks(kit)[0], NEXT_LOOK).toMatch(/Upgraded marketplace `isoplan`/);
  expect(changed(before, filesOf(pluginHere(kit)))).toEqual([]);
  // The next has nothing to fetch, until there is a release.
  await expect.poll(() => checks(kit)[1], NEXT_LOOK).toMatch(/already up to date\./);
  publish(kit);
  await expect.poll(() => versionsHere(kit), NEXT_LOOK).toEqual([NEW]);
  expect(hasMerged(kit)).toBe(true);
});

test("two Isoplan apps, each with a folder of its own, and one Codex: one of them looks at a time, and the plugin is up to date after that", { timeout: 300_000 }, async () => {
  // Each git takes long enough for the other app to be at it as well.
  const kit = await codexKit({ fromGit: { answersInMs: 3000 }, app: false });
  const { computer } = kit;
  const claudeDir = path.join(computer.root, "claude-2");
  fs.cpSync(computer.claudeDir, claudeDir, { recursive: true });
  const second = { ...computer, claudeDir, env: { ...computer.env, CLAUDE_CONFIG_DIR: claudeDir } };
  const other = { computer: second, app: isoplanApp(second, path.join(computer.root, "market", "packages", "mod")) };
  onTestFinished(() => other.app.stop());
  for (const one of [kit, other]) {
    await hasBeenOpened(one.computer);
    checkOften(one);
  }
  publish(kit);
  await Promise.all([kit.app.start(), other.app.start()]);
  const both = () => [kit, other].map((one) => checks(one)[0]);
  await expect.poll(both, NEXT_LOOK).toEqual([expect.any(String), expect.any(String)]);
  expect(both()).toEqual(expect.arrayContaining([expect.stringMatching(/Upgraded marketplace `isoplan`/), expect.stringMatching(/not run, as another Isoplan app on this computer is at it/)]));
  expect(versionsHere(kit)).toEqual([NEW]);
});

test("a server that takes the connection and never answers: the check ends well before its five minutes, and none of its programs run on", { timeout: 300_000 }, async () => {
  const connections = new Set<Socket>();
  const server = createServer((socket) => void connections.add(socket.on("error", () => {})));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    for (const socket of connections) socket.destroy();
    server.close();
  });
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/plugin.git`;
  const kit = await codexKit({ fromGit: { answersInMs: 0 }, app: false });
  await hasBeenOpened(kit.computer);
  const config = path.join(kit.computer.codexHome, "config.toml");
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace(/(\[marketplaces\.isoplan\][^[]*source = )"[^"]*"/, `$1"${address}"`));
  checkOften(kit);
  await kit.app.start();
  await expect.poll(() => connections.size, NEXT_LOOK).toBeGreaterThan(0);
  await expect.poll(() => checks(kit)[0], { timeout: 60_000 }).toMatch(/upgrade isoplan, for .*: failed with exit code 1: /);
  await kit.app.stop();
  await expect.poll(() => processesHere().filter(({ command }) => command.includes(address)), { timeout: 10_000 }).toEqual([]);
});

test("removed by the person while a check fetches, it stays removed: Isoplan goes from Codex, and the next one says nothing of it", { timeout: 400_000 }, async () => {
  const { kit, open } = await used();
  const { computer } = kit;
  await open.quit();
  fs.copyFileSync(computer.env.GIT_CONFIG_GLOBAL!, path.join(computer.env.HOME!, ".gitconfig"));
  publish(kit);
  onGitHub(computer, path.join(computer.root, "market"), "isoplan-app/isoplan-plugin", 6000);
  checkOften(kit);
  // A folder there means that it has seen the new version, and is fetching it.
  const fetching = path.join(computer.codexHome, ".tmp", "marketplaces", ".staging");
  await expect.poll(() => fs.existsSync(fetching) && fs.readdirSync(fetching).length, { ...NEXT_LOOK, interval: 50 }).toBeGreaterThan(0);
  runCodex(computer, "plugin", "remove", "isoplan@isoplan");
  const ofIsoplan = () => ({
    plugin: fs.existsSync(path.join(computer.codexHome, "plugins", "cache", "isoplan", "isoplan")),
    hooks: fs.existsSync(hooksPath(computer.codexHome)),
    footer: footerIn(fs.readFileSync(path.join(computer.codexHome, "config.toml"), "utf8")),
  });
  await expect.poll(ofIsoplan, { timeout: 150_000 }).toEqual({ plugin: false, hooks: false, footer: "none" });
  const next = await kit.open();
  await next.type("hello");
  await next.until(/Worked for/, { ms: 60_000 });
  expect(next.text(true)).not.toMatch(/Hook failed|Status line unavailable/);
});

test("while a Codex that has just started may be looking itself no check is made, and one is once it has had the time", { timeout: 400_000 }, async () => {
  const kit = await codexKit({ fromGit: { answersInMs: 0 }, app: false });
  await hasBeenOpened(kit.computer);
  checkOften(kit);
  await kit.app.start();
  await expect.poll(() => checks(kit).length, NEXT_LOOK).toBe(1);
  checkOften(kit, 3600);
  const codex = await kit.open();
  // The app looks once a minute, and by then a check is due.
  await sleep(75_000);
  expect(checks(kit)).toHaveLength(1);
  checkOften(kit);
  await expect.poll(() => checks(kit)[1], NEXT_LOOK).toMatch(/Marketplace `isoplan` is already up to date\./);
  expect(codex.text(true)).not.toMatch(WARNING);
});
