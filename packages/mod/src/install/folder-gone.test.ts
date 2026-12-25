import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { isGone } from "./folder-gone.js";

const folder = (...names: string[]) => {
  const at = path.join(...names);
  fs.mkdirSync(at, { recursive: true });
  return at;
};

test("a folder is gone when it was removed, alone or with those that held it", async () => {
  const root = tempRoot();
  const projects = folder(root, "projects");
  folder(projects, "another");
  expect(await isGone(folder(projects, "shop", ".codex"))).toBe(false);
  for (const removed of [path.join(projects, "shop", ".codex"), path.join(projects, "shop")]) {
    fs.rmSync(removed, { recursive: true });
    expect(await isGone(path.join(projects, "shop", ".codex"))).toBe(true);
  }
});

test("one on a drive that isn't there now may only be away", async (t) => {
  if (process.platform !== "win32") return t.skip();
  const none = [..."ZYXWVUTSRQP"].map((letter) => `${letter}:\\`).find((drive) => !fs.existsSync(drive));
  if (!none) return t.skip();
  expect(await isGone(path.join(none, "work", ".codex"))).toBe(false);
});

test("one behind a link that leads nowhere now may only be away", async () => {
  const root = tempRoot();
  const drive = folder(root, "drive");
  // A junction: Windows lets everyone make one.
  fs.symlinkSync(drive, path.join(root, "work"), "junction");
  fs.rmSync(drive, { recursive: true });
  expect(await isGone(path.join(root, "work", "shop", ".codex"))).toBe(false);
});

// Only a Mac has a /Volumes.
test.skipIf(process.platform !== "darwin").each(["/Volumes/None of this name/shop/.codex", "/Volumes/None of this name"])("on a Mac, %s may be on a drive that is away", async (at) => {
  expect(await isGone(at)).toBe(false);
});

test("on a Mac and on Linux, one that was in a folder with nothing in it now may be on a drive that is away", async () => {
  const root = tempRoot();
  const drive = folder(root, "drive");
  const at = path.join(drive, "shop", ".codex");
  expect(await isGone(at, "linux")).toBe(false);
  expect(await isGone(at, "win32")).toBe(true);
  fs.writeFileSync(path.join(drive, "notes.txt"), "");
  expect(await isGone(at, "linux")).toBe(true);
});
