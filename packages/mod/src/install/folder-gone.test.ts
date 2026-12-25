import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { isBehindDeadLink, isOnOtherDrive } from "./folder-gone.js";

const folder = (...names: string[]) => {
  const at = path.join(...names);
  fs.mkdirSync(at, { recursive: true });
  return at;
};
// A junction: Windows lets everyone make one.
const link = (at: string, to: string) => (fs.symlinkSync(to, at, "junction"), at);

test("a folder is on the drive that Isoplan's own is on, also through a link; one that isn't there can't be told", async () => {
  const root = tempRoot();
  const own = folder(root, "isoplan");
  expect(await isOnOtherDrive(own, folder(root, "projects", "shop", ".codex"))).toBe(false);
  expect(await isOnOtherDrive(own, path.join(link(path.join(root, "work"), path.join(root, "projects")), "shop"))).toBe(false);
  expect(await isOnOtherDrive(own, path.join(root, "none"))).toBe(true);
});

test("one on another drive is known to be", async (t) => {
  const own = tempRoot();
  const others = process.platform === "win32" ? [..."DEFGHIJKLMNOPQRSTUVWXYZ"].map((letter) => `${letter}:\\`) : ["/dev"];
  const other = others.find((at) => fs.existsSync(at) && path.parse(own).root.toLowerCase() !== at.toLowerCase());
  if (!other) return t.skip();
  expect(await isOnOtherDrive(own, other)).toBe(true);
});

test("one behind a link that leads nowhere now may only be away; one that was removed isn't behind any", async () => {
  const root = tempRoot();
  const drive = folder(root, "drive");
  const work = link(path.join(root, "work"), drive);
  expect(await isBehindDeadLink(path.join(work, "shop", ".codex"))).toBe(false);
  fs.rmSync(drive, { recursive: true });
  for (const at of [work, path.join(work, "shop", ".codex")]) expect(await isBehindDeadLink(at)).toBe(true);
  expect(await isBehindDeadLink(path.join(root, "projects", "shop", ".codex"))).toBe(false);
});
