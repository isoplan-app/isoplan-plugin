import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { createNewerPlugin } from "./newer-plugin.js";

function versions(...names: string[]): string {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "versions-"));
  onTestFinished(() => fs.rmSync(cache, { recursive: true, force: true }));
  for (const name of names) fs.mkdirSync(path.join(cache, name));
  return cache;
}

test("a newer version that Codex has put beside this one is found, and said once", async () => {
  const cache = versions("0.9.0", "0.10.0");
  let now = 0;
  let said = 0;
  const look = createNewerPlugin({ plugin: { root: path.join(cache, "0.10.0"), version: "0.10.0" }, found: () => said++, now: () => now });
  await look();
  expect(said).toBe(0);
  fs.mkdirSync(path.join(cache, "0.11.0"));
  // The footer asks each second, and the folder is read far less often.
  await look();
  expect(said).toBe(0);
  now += 10_000;
  await Promise.all([look(), look()]);
  now += 10_000;
  await look();
  expect(said).toBe(1);
});

test("Codex has taken this version's folder away as it put the newer one in", async () => {
  const cache = versions("1.0.0");
  let said = 0;
  await createNewerPlugin({ plugin: { root: path.join(cache, "0.10.0"), version: "0.10.0" }, found: () => said++ })();
  expect(said).toBe(1);
});

test("a plugin run from a folder that isn't named for its version, or whose folder can't be read, has none", async () => {
  const cache = versions("mod", "99.0.0");
  let said = 0;
  await createNewerPlugin({ plugin: { root: path.join(cache, "mod"), version: "0.10.0" }, found: () => said++ })();
  await createNewerPlugin({ plugin: { root: path.join(cache, "gone", "0.10.0"), version: "0.10.0" }, found: () => said++ })();
  expect(said).toBe(0);
});
