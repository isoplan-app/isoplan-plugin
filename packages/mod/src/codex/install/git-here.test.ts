import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../../data-layer/fixture.js";
import { hasGit } from "./git-here.js";

const folder = (...files: string[]) => {
  const dir = tempRoot();
  for (const file of files) fs.writeFileSync(path.join(dir, file), "");
  return dir;
};

test("git is found on the PATH, by the name this system starts it by", async () => {
  const [none, windows, unix] = [folder("gitk"), folder("git.exe"), folder("git")];
  if (process.platform === "win32") {
    expect(await hasGit({ platform: "win32", PATH: `;${none};${windows}` })).toBe(true);
    expect(await hasGit({ platform: "win32", PATH: `${none};${unix}` })).toBe(false);
  } else {
    expect(await hasGit({ platform: "linux", PATH: `:${none}:${unix}` })).toBe(true);
    expect(await hasGit({ platform: "linux", PATH: `${none}:${windows}` })).toBe(false);
  }
  expect(await hasGit({ PATH: "" })).toBe(false);
});

test.runIf(process.platform === "darwin")("a Mac's own /usr/bin/git counts only once git is installed behind it", async () => {
  expect(await hasGit({ PATH: "/usr/bin", hasTools: async () => false })).toBe(false);
  expect(await hasGit({ PATH: "/usr/bin", hasTools: async () => true })).toBe(true);
});
