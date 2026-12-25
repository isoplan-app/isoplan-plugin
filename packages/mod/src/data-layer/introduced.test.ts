import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { introducedPath, introduceOnce } from "./introduced.js";

test("the headless commands are introduced once per Claude config folder: the first ask marks it, every later one is refused (isoplan-app#526)", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "isoplan-introduced-"));
  const file = introducedPath(dir);
  expect(await Promise.all([introduceOnce(file), introduceOnce(file)])).toEqual(expect.arrayContaining([true, false]));
  expect(await introduceOnce(file)).toBe(false);
  await fs.rm(dir, { recursive: true, force: true });
});

test("Codex's own commands are introduced once too, whether or not Claude Code's were", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "isoplan-introduced-"));
  expect(await introduceOnce(introducedPath(dir))).toBe(true);
  expect(await introduceOnce(introducedPath(dir, "codex"))).toBe(true);
  expect(await introduceOnce(introducedPath(dir, "codex"))).toBe(false);
  await fs.rm(dir, { recursive: true, force: true });
});
