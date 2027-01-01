// One command of an agent may change a hundred files that others changed too: the computer goes on being usable.

import path from "node:path";
import { expect, test, vi } from "vitest";
import type { RunGit } from "../handoff/git.js";
import { comparisons, run, twoClones } from "./fixture.js";

vi.setConfig({ testTimeout: 60_000 });

/** What `work` gives for each of `count` files changed at once, and how many of them git was at at a time. */
async function changedAtOnce(count: number, timeoutMs: number) {
  const files = Object.fromEntries(Array.from({ length: count }, (_, n) => [`src/f${n}.ts`, "one\ntwo\nthree\n"]));
  const { kim } = twoClones({ files });
  for (const file of Object.keys(files)) kim.write("one\nkim's\nthree\n", file);
  const at = new Map<string, number>();
  let most = 0;
  const counted: RunGit = async (args, o) => {
    const one = o.env?.GIT_OBJECT_DIRECTORY;
    if (!one) return run(args, o);
    at.set(one, (at.get(one) ?? 0) + 1);
    most = Math.max(most, at.size);
    try {
      return await run(args, o);
    } finally {
      const left = at.get(one)! - 1;
      if (left) at.set(one, left);
      else at.delete(one);
    }
  };
  const app = comparisons({ run: counted, timeoutMs });
  const from = Date.now();
  const found = await Promise.all(Object.keys(files).map((file) => app.numbers(path.join(kim.dir, file), null)));
  return { most, took: Date.now() - from, results: found.map(({ result }) => result) };
}

test("a few files are compared at a time, and the time one may take begins with it", async () => {
  const [one] = [await changedAtOnce(1, 60_000)];
  // Were they all begun at once, the last would have run out of time.
  const all = await changedAtOnce(20, Math.max(2500, one!.took * 4));
  expect(all.most).toBeLessThanOrEqual(3);
  expect(all.results).toEqual(all.results.map(() => "numbers"));
});
