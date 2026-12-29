import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../../data-layer/fixture.js";
import { completeFrom, keptDays, managedSettingsPath } from "./complete-from.js";

const first = { before: null, countedOn: null, oldestKept: "2026-10-01" };

test("a first count is complete for as many days as transcripts are kept, today included, and never from before anything was counted", () => {
  expect(completeFrom({ ...first, today: "2026-12-26", kept: 30, earliest: "2026-10-01" })).toBe("2026-11-27");
  expect(completeFrom({ ...first, today: "2026-12-26", kept: 1, earliest: "2026-10-01" })).toBe("2026-12-26");
  expect(completeFrom({ ...first, today: "2026-12-26", kept: 365, earliest: "2026-11-20" })).toBe("2026-11-20");
  expect(completeFrom({ ...first, today: "2026-12-26", kept: 365, earliest: "2026-02-01" })).toBe("2026-10-01");
  expect(completeFrom({ ...first, today: "2026-12-26", kept: 60, earliest: "2026-02-01" })).toBe("2026-10-28");
  expect(completeFrom({ ...first, today: "2026-12-26", kept: 30, earliest: null })).toBeNull();
});

test("a longer period set only lately doesn't make the days deleted before it complete, though an old transcript with their lines is left", () => {
  const lately = { ...first, today: "2026-12-26", kept: 365, earliest: "2026-02-01" };
  for (const oldestKept of ["2026-12-20", "2026-11-28", null]) expect(completeFrom({ ...lately, oldestKept })).toBe("2026-11-27");
  expect(completeFrom({ ...lately, kept: 10, oldestKept: "2026-12-20" })).toBe("2026-12-17");
});

test("a later count keeps it, unless transcripts written since the last count may be gone", () => {
  const later = { before: "2026-11-01", kept: 30, earliest: "2026-10-01", oldestKept: "2026-10-01" };
  expect(completeFrom({ ...later, today: "2026-12-26", countedOn: "2026-11-27" })).toBe("2026-11-01");
  expect(completeFrom({ ...later, today: "2026-12-26", countedOn: "2026-11-26" })).toBe("2026-11-27");
  // It never moves back, whatever the settings say now.
  expect(completeFrom({ ...later, before: "2026-12-20", kept: 365, today: "2026-12-26", countedOn: "2026-12-25" })).toBe("2026-12-20");
});

test("an organization's setting wins over the person's, and 30 days stand for none that can be used", async () => {
  const dir = tempRoot();
  const [managed, own] = [path.join(dir, "managed.json"), path.join(dir, "settings.json")];
  expect(await keptDays([managed, own])).toBe(30);
  fs.writeFileSync(own, JSON.stringify({ cleanupPeriodDays: 90 }));
  expect(await keptDays([managed, own])).toBe(90);
  fs.writeFileSync(managed, JSON.stringify({ cleanupPeriodDays: 7 }));
  expect(await keptDays([managed, own])).toBe(7);
  fs.writeFileSync(managed, "{ not json");
  fs.writeFileSync(own, JSON.stringify({ cleanupPeriodDays: "long" }));
  expect(await keptDays([managed, own])).toBe(30);
  expect(managedSettingsPath("win32", {})).toBe("C:\\Program Files\\ClaudeCode\\managed-settings.json");
});
