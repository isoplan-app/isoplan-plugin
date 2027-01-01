import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { runnerScriptPath } from "../../install/runner-copy.js";
import { computer } from "../../install/two-agents-fixture.js";
import { uninstallInBackground } from "../../install/uninstall.js";
import { uninstallLockPath } from "../../install/uninstall-lock.js";
import { runnerLockPath } from "../../runner/start.js";
import { alive, takeLock } from "../../wake/lock.js";
import { startApp } from "./start-app.js";

/** A computer that Isoplan is set up on for Codex, with a session open and its app ended. */
async function withSession(before: (c: ReturnType<typeof computer>) => unknown = () => {}) {
  const c = computer();
  await before(c);
  c.codex.install("0.30.0");
  await c.codex.start("0.30.0");
  fs.rmSync(runnerLockPath(c.claudeDir), { force: true });
  c.spawned.length = 0;
  const start = () => startApp({ paths: c.paths, setUp: c.codex.setUp(), spawn: (args) => void c.spawned.push(args) });
  return { ...c, start };
}
const app = (c: { claudeDir: string }) => [runnerScriptPath(c.claudeDir), "--claude-dir", c.claudeDir, "--inherited-env"];
const uninstalls = (c: { isoplan: string }) => [path.join(c.isoplan, "wake.mjs"), "--uninstall"];

test("a session's app that has ended is started again", async () => {
  const c = await withSession();
  expect(await c.start()).toBe("started");
  expect(c.spawned).toEqual([app(c)]);
});

test("once the plugin was removed nothing is started while it is taken off the computer, nor after", async () => {
  const c = await withSession();
  c.codex.uninstall();
  await takeLock(uninstallLockPath(c.claudeDir), process.pid, alive, false, Date.now());
  expect(await c.start()).toBe("not-installed");
  fs.rmSync(uninstallLockPath(c.claudeDir));
  await uninstallInBackground(c.paths, { recheckMs: 0 });
  expect(c.files()).toEqual(null);
  expect(await c.start()).toBe("not-installed");
  expect(c.spawned).toEqual([]);
  expect(c.files()).toEqual(null);
});

test("removed while no app ran to notice, or with its uninstall cut off, it is taken off the computer from here", async () => {
  const c = await withSession();
  c.codex.uninstall();
  expect(await c.start()).toBe("not-installed");
  expect(c.spawned).toEqual([uninstalls(c)]);
});

test("removed from Codex, the app goes on for Claude Code, which has the plugin on", async () => {
  const c = await withSession(async (c) => {
    c.claude.install("0.30.0");
    await c.claude.start("0.30.0");
  });
  c.codex.uninstall();
  expect(await c.start()).toBe("started");
  expect(c.spawned).toEqual([uninstalls(c), app(c)]);
});

test("turned off in Codex, nothing is started for the sessions still open", async () => {
  const c = await withSession();
  c.codex.turn("off");
  expect(await c.start()).toBe("not-installed");
  expect(c.spawned).toEqual([]);
  c.codex.turn("on");
  expect(await c.start()).toBe("started");
});
