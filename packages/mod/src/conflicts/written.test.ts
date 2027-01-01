// An edit is known as its call is made, and may be written a while later: once its person allows it, say.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { fileAsItIs, written } from "./written.js";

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

test("one whose permissions alone change isn't: Codex changes those of every file in the folder before its first patch, on Windows", async () => {
  const at = oldFile();
  const called = Date.now() - 1000;
  const asHeard = fileAsItIs(at);
  fs.chmodSync(at, 0o444);
  expect(fs.statSync(at).ctimeMs).toBeGreaterThan(called);
  expect(await written(at, called, once({ asHeard }))).toBe(false);
  fs.chmodSync(at, 0o666);
  const waiting = written(at, called, once({ asHeard, withinMs: 5000 }));
  setTimeout(() => fs.writeFileSync(at, "two\n"), 60);
  expect(await waiting).toBe(true);
});

test("an older file that is moved into its place, or copied there with its times, is another than when the call was heard of", async () => {
  const at = oldFile();
  const asHeard = fileAsItIs(at);
  const other = oldFile();
  fs.renameSync(other, at);
  expect(await written(at, Date.now(), once({ asHeard }))).toBe(true);
  const [copied, before] = [oldFile(), new Date(LONG_AGO.getTime() - 60_000)];
  const itsOwn = fileAsItIs(copied);
  fs.writeFileSync(copied, "two\n");
  fs.utimesSync(copied, before, before);
  expect(await written(copied, Date.now(), once({ asHeard: itsOwn }))).toBe(true);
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
