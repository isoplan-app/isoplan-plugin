import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import type { Config } from "../data-layer/config.js";
import { tempRoot } from "../data-layer/fixture.js";
import { localDay } from "../usage/day.js";
import { keepAccount } from "./account-file.js";
import { countInChild } from "./count-in-child.js";
import { profileFiles } from "./folder.js";
import { readHandovers } from "./handovers.js";
import { madeUpCounts } from "./made-up-counts.js";
import { openOffer } from "./offer.js";
import { runProfileJob, type ProfileJob } from "./profile-job.js";
import { writeWhole } from "./whole-file.js";

const HOUR = 3600000;
const jobs: ProfileJob[] = [];
afterEach(() => jobs.splice(0).forEach((j) => j.stop()));

/** A job whose clock the test moves, with its looks made by hand. */
function job(settings: Partial<Config> = {}) {
  const folder = tempRoot();
  const clock = { now: Date.now() };
  const config = { countUsage: true, countUsageHours: 6, ...settings } as Config;
  const did: string[] = [];
  const answer = { nextSeconds: 900, counted: true };
  const logged: string[] = [];
  const j = runProfileJob(folder, {
    config: async () => config,
    count: async () => (did.push("count"), answer.counted),
    stopCount: () => did.push("stop"),
    send: async () => (did.push("send"), { state: "sent", nextSeconds: answer.nextSeconds }),
    log: (l) => void logged.push(l),
    now: () => clock.now,
    firstLookMs: 1e9,
  });
  jobs.push(j);
  const look = async () => (await j.look(), did.splice(0));
  const connect = (key = "k1") => keepAccount(folder, { key, email: "ana@example.com", origin: "http://127.0.0.1:1" });
  return { folder, files: profileFiles(folder), clock, config, answer, logged, j, look, connect };
}

test("with no profile it counts every countUsageHours, and never sends", async () => {
  const t = job();
  expect(await t.look()).toEqual(["count"]);
  t.clock.now += 5.9 * HOUR;
  expect(await t.look()).toEqual([]);
  t.clock.now += 0.2 * HOUR;
  expect(await t.look()).toEqual(["count"]);
  expect((await readHandovers(t.folder))!.sent).toEqual({});
});

test("a count made before the app started again isn't made again until it is old", async () => {
  const t = job();
  await writeWhole(t.files.totals, madeUpCounts({}, new Date(t.clock.now - HOUR)).totals);
  expect(await t.look()).toEqual([]);
  t.clock.now += 5.1 * HOUR;
  expect(await t.look()).toEqual(["count"]);
});

test("a count that failed is left for a while", async () => {
  const t = job();
  t.answer.counted = false;
  expect(await t.look()).toEqual(["count"]);
  t.clock.now += 60000;
  expect(await t.look()).toEqual([]);
  t.clock.now += HOUR;
  expect(await t.look()).toEqual(["count"]);
});

test("with a profile it counts, then sends, as often as accounts asks, and at once when it is connected anew", async () => {
  const t = job();
  await t.connect();
  expect(await t.look()).toEqual(["count", "send"]);
  t.clock.now += 899 * 1000;
  expect(await t.look()).toEqual([]);
  t.clock.now += 1000;
  t.answer.nextSeconds = 60;
  expect(await t.look()).toEqual(["count", "send"]);
  await t.connect("k2");
  expect(await t.look()).toEqual(["count", "send"]);
  // A clock set back makes it due, not much later.
  t.clock.now -= 5 * HOUR;
  expect(await t.look()).toEqual(["count", "send"]);
});

test("it never counts while countUsage is off, or once the person deleted their profile", async () => {
  const off = job({ countUsage: false });
  expect(await off.look()).not.toContain("count");
  expect(await off.j.counts()).toBe(false);
  await off.connect();
  expect(await off.look()).toEqual(["send"]);
  expect(fs.existsSync(off.files.handovers)).toBe(false);

  const deleted = job();
  await writeWhole(deleted.files.stopped, {});
  expect(await deleted.look()).not.toContain("count");
  expect(await deleted.j.counts()).toBe(false);
});

test("whatever goes wrong is a line in the log, with nothing of the error's text, and the next look goes on", async () => {
  const t = job();
  const real = t.config;
  let broken = true;
  const j = runProfileJob(t.folder, { config: async () => (broken ? Promise.reject(new Error("C:/secret/path")) : real), count: async () => true, stopCount: () => {}, send: async () => ({ state: "sent", nextSeconds: 60 }), log: (l) => void t.logged.push(l), firstLookMs: 1e9 });
  jobs.push(j);
  await j.look();
  expect(t.logged).toHaveLength(1);
  expect(t.logged[0]).not.toContain("secret");
  broken = false;
  await j.look();
  expect(t.logged).toHaveLength(1);
});

test("looks that keep failing come ever further apart, and as often as before once one goes well", async () => {
  const folder = tempRoot();
  let looks = 0;
  let broken = true;
  const config = async () => (looks++, broken ? Promise.reject(new Error("broken")) : ({ countUsage: false } as Config));
  jobs.push(runProfileJob(folder, { config, count: async () => true, stopCount: () => {}, send: async () => ({ state: "sent", nextSeconds: 60 }), log: () => {}, firstLookMs: 0, lookMs: 5 }));
  await new Promise((r) => setTimeout(r, 600));
  // 10 + 20 + 40 + … rather than every 5 ms.
  expect(looks).toBeLessThan(12);
  broken = false;
  looks = 0;
  await expect.poll(() => looks, { timeout: 10000 }).toBeGreaterThan(20);
});

test("a profile, once connected, ends its offer for good", async () => {
  const t = job();
  await t.look();
  await writeWhole(t.files.totals, madeUpCounts({ "claude-code": { from: "2026-01-01", days: { [localDay(new Date())]: {} } } }, new Date()).totals);
  expect(await openOffer(t.folder, 1)).toMatchObject({ sessions: 1 });
  await t.connect();
  await t.look();
  fs.rmSync(t.files.account);
  expect(await openOffer(t.folder, 1)).toBeNull();
});

test("the count runs as a process of its own: told whether it went well, and ended when it takes too long or the app stops", async () => {
  const dir = tempRoot();
  const script = (name: string, text: string) => (fs.writeFileSync(path.join(dir, name), text), path.join(dir, name));
  const logged: string[] = [];
  const run = (file: string, limitMs?: number) => countInChild({ script: file, cwd: dir, log: (l) => void logged.push(l), node: process.execPath, ...(limitMs && { limitMs }) });
  expect(await run(script("ok.mjs", "")).count()).toBe(true);
  expect(await run(script("crash.mjs", "throw new Error('C:/secret/path')")).count()).toBe(false);
  expect(await run(path.join(dir, "missing.mjs")).count()).toBe(false);
  expect(logged.join("\n")).not.toContain("secret");
  // Told how long it has, with time left to write down what it counted.
  expect(await run(script("within.mjs", "const ms = Number(process.argv[process.argv.indexOf('--within') + 1]); process.exit(ms > 4000 && ms < 9000 ? 0 : 1)"), 10000).count()).toBe(true);
  const slow = script("slow.mjs", "setInterval(() => {}, 1000)");
  expect(await run(slow, 300).count()).toBe(false);
  const child = run(slow);
  const counting = child.count();
  setTimeout(child.stop, 300);
  expect(await counting).toBe(false);
});
