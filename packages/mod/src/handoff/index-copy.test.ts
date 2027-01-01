import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { git, remoteAndClone } from "./fixture.js";
import { copyIndex } from "./index-copy.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

test("a change made in the same instant as git's index was written is seen through the copy, as git itself sees it", async () => {
  const { clone } = remoteAndClone(tempRoot());
  const file = path.join(clone, "app.js");
  const index = path.join(clone, ".git", "index");
  // The file's times and size as the index has them, and the index as old as the file: only reading it tells.
  git(clone, "config", "core.trustctime", "false");
  const then = Math.floor(Date.now() / 1000) - 60;
  fs.utimesSync(file, then, then);
  git(clone, "update-index", "--refresh");
  const was = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, was.replace("1", "2"));
  fs.utimesSync(file, then, then);
  fs.utimesSync(index, then, then);

  const changed = (at: string) => {
    process.env.GIT_INDEX_FILE = at;
    try {
      return git(clone, "diff-files", "--name-only");
    } finally {
      delete process.env.GIT_INDEX_FILE;
    }
  };
  expect(changed(index)).toBe("app.js");
  const copy = path.join(clone, "..", "index-copy");
  expect(await copyIndex(index, copy)).toBe(true);
  expect(changed(copy)).toBe("app.js");
  // Dated now, as a plain copy is on macOS and Linux, it hides the change: that is what this one is for.
  fs.utimesSync(copy, new Date(), new Date());
  expect(changed(copy)).toBe("");
  expect(await copyIndex(path.join(clone, "nowhere"), copy)).toBe(false);
});
