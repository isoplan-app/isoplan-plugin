// An edit is known as its call is made, and may be written a while later: once its person allows it, say.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { written } from "./written.js";

const LONG_AGO = new Date(Date.now() - 3600_000);
function file(): string {
  const at = path.join(tempRoot(), "cart.ts");
  fs.writeFileSync(at, "one\n");
  return at;
}
/** One whose last change is an hour old; on Windows and macOS its change time is now, which no test can set back, so that is left out here. */
function oldFile(): string {
  const at = file();
  fs.utimesSync(at, LONG_AGO, LONG_AGO);
  return at;
}
const once = (o: Partial<Parameters<typeof written>[2]> = {}) => ({ withinMs: 300, pollMs: 20, grainMs: 100, ...o });

test("a file that changed after the call is written", async () => {
  const at = file();
  expect(await written(at, fs.statSync(at).mtimeMs - 5, once())).toBe(true);
});

test("one that hasn't changed since the call isn't, until it does", async () => {
  const at = oldFile();
  const called = Date.now() + 5000;
  expect(await written(at, called, once())).toBe(false);
  const waiting = written(at, called, once({ withinMs: 5000 }));
  const then = new Date(called + 10);
  setTimeout(() => fs.utimesSync(at, then, then), 60);
  expect(await waiting).toBe(true);
});

test("a file system that keeps times to the second or two may give a moment before the call: that counts once it had time to be written", async () => {
  const at = file();
  const from = Date.now();
  expect(await written(at, Math.max(fs.statSync(at).mtimeMs, fs.statSync(at).ctimeMs) + 60, once())).toBe(true);
  expect(Date.now() - from).toBeGreaterThanOrEqual(90);
});

test("a file that is gone has nothing to wait for", async () => {
  expect(await written(path.join(tempRoot(), "gone.ts"), Date.now() + 5000, once())).toBe(true);
});

test("nobody waits once it is called off", async () => {
  const off = new AbortController();
  const waiting = written(oldFile(), Date.now() + 5000, once({ withinMs: 60_000, signal: off.signal }));
  off.abort();
  expect(await waiting).toBe(false);
});
