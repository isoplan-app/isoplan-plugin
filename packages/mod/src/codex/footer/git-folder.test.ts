import { expect, test } from "vitest";
import { createFolderInGit } from "./git-folder.js";

test("the branch is what was last found, at once, and a switch is seen a few seconds later", async () => {
  let at = 0;
  let branch = "main";
  const inGit = createFolderInGit({ resolve: async () => ({ toplevel: "/work/app", commonDir: "/work/app/.git", branch }) }, () => at);
  expect(inGit("/work/app/src")).toBeNull();
  await Promise.resolve();
  expect(inGit("/work/app/src")).toEqual({ branch: "main", project: "app" });
  branch = "feat/cart";
  at = 6000;
  expect(inGit("/work/app/src")?.branch).toBe("main");
  await Promise.resolve();
  expect(inGit("/work/app/src")?.branch).toBe("feat/cart");
});
