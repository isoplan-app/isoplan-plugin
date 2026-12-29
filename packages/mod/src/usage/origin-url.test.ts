import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { git } from "../handoff/fixture.js";
import { originUrl } from "./origin-url.js";

test.each(["https://github.com/ana/app.git", "git@github.com:ana/app.git", "https://github.com/ana/with;odd#chars"])("%s is read from a repo's config as git reads it", async (url) => {
  const repo = tempRoot();
  await git(repo, "init", "-q");
  await git(repo, "remote", "add", "up", "https://github.com/other/app");
  await git(repo, "remote", "add", "origin", url);
  expect(originUrl(fs.readFileSync(path.join(repo, ".git", "config"), "utf8"))).toBe(url);
});

test("a repo with no origin has no address", () => {
  expect(originUrl('[core]\n\tbare = false\n[remote "up"]\n\turl = https://github.com/x/y\n')).toBeNull();
  expect(originUrl("")).toBeNull();
});
