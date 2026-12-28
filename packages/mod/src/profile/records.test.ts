import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { readDrivenSessions, recordDrivenSession } from "./driven-sessions.js";
import { profileDir, profileFiles } from "./folder.js";
import { readHandovers } from "./handovers.js";
import { usageRecords } from "./records.js";

test("a session driven from the floor is recorded by the id its transcript has, and an old one is let go", async () => {
  const folder = tempRoot();
  await recordDrivenSession(folder, "claude-code:old", new Date(2026, 5, 1));
  await recordDrivenSession(folder, "claude-code:s1", new Date(2026, 11, 19));
  await recordDrivenSession(folder, "claude-code:s2", new Date(2026, 11, 20));
  expect(await readDrivenSessions(folder)).toEqual({ s1: "2026-12-19", s2: "2026-12-20" });
});

test("nothing is recorded while counting is off or stopped", async () => {
  const off = tempRoot();
  const records = usageRecords(off, async () => ({ countUsage: false }));
  await records.handover("sent", "h1");
  await records.driven("claude-code:s1");
  expect(fs.existsSync(profileDir(off))).toBe(false);

  const stopped = tempRoot();
  const files = profileFiles(profileDir(stopped));
  fs.mkdirSync(path.dirname(files.stopped), { recursive: true });
  fs.writeFileSync(files.stopped, "{}");
  const again = usageRecords(stopped, async () => ({ countUsage: true }));
  await again.handover("sent", "h1");
  await again.driven("claude-code:s1");
  expect(fs.readdirSync(profileDir(stopped))).toEqual(["stopped.json"]);
});

test("recorded while counting is on, and a config that can't be read stops nothing else", async () => {
  const dir = tempRoot();
  const records = usageRecords(dir, async () => ({ countUsage: true }));
  await records.handover("taken", "h1");
  await records.driven("claude-code:s1");
  expect(Object.keys((await readHandovers(profileDir(dir)))!.taken)).toEqual(["h1"]);
  expect(Object.keys(await readDrivenSessions(profileDir(dir)))).toEqual(["s1"]);
  await usageRecords(dir, async () => Promise.reject(new Error("no"))).handover("taken", "h2");
});
