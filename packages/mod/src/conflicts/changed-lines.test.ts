// Reading the places two files differ in out of what git prints, against real git. That they are the
// places a merge goes by is lines-touch.test.ts's.

import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import type { ConflictPlace } from "@isoplan/protocol";
import { changesBetween } from "./changed-lines.js";
import { ENV, git, run } from "./fixture.js";
import { linesAt, withLinesAt } from "./lines-at-places.js";
import { tempRoot } from "../data-layer/fixture.js";

vi.setConfig({ testTimeout: 60_000 });

async function changes(before: string, now: string, config: Record<string, string> = {}): Promise<ConflictPlace[]> {
  const dir = tempRoot();
  git(dir, "init", "-q");
  for (const [key, value] of Object.entries(config)) git(dir, "config", key, value);
  const ids = [before, now].map((text, n) => {
    fs.writeFileSync(path.join(dir, `${n}`), text);
    return git(dir, "hash-object", "-w", "--no-filters", `${n}`);
  });
  const ask = async (_: string, args: string[], more?: { input?: string }) => {
    const r = await run(args, { cwd: dir, env: { GIT_CONFIG_GLOBAL: ENV.GIT_CONFIG_GLOBAL }, timeoutMs: 30_000, ...more });
    if (r.code !== 0) throw new Error(r.stderr);
    return r.stdout;
  };
  return (await changesBetween({ ask }, [[ids[0]!, ids[1]!]]))[0]!.histogram;
}

test.each<[name: string, before: string, now: string, places: ConflictPlace[]]>([
  ["no change", "a\nb\n", "a\nb\n", []],
  ["a line changed", "a\nb\nc\n", "a\nB\nc\n", [{ from: 2, count: 1, lines: "B\n" }]],
  ["the first line put in, and the last taken out", "a\nb\nc\nd\n", "0\na\nb\nc\n", [{ from: 0, count: 0, lines: "0\n" }, { from: 4, count: 1, lines: "" }]],
  ["one line apart is two places", "a\nb\nc\n", "A\nb\nC\n", [{ from: 1, count: 1, lines: "A\n" }, { from: 3, count: 1, lines: "C\n" }]],
  ["an empty file filled", "", "a\n", [{ from: 0, count: 0, lines: "a\n" }]],
  ["a file emptied", "a\nb\n", "", [{ from: 1, count: 2, lines: "" }]],
  ["the last line's end taken away", "a\nb\n", "a\nb", [{ from: 2, count: 1, lines: "b" }]],
  ["the last line's end put there", "a\nb", "a\nb\n", [{ from: 2, count: 1, lines: "b\n" }]],
  ["no end before or after", "a\nb", "a\nc", [{ from: 2, count: 1, lines: "c" }]],
  ["a line put in before a last one with no end", "a\nb", "a\nx\nb", [{ from: 1, count: 0, lines: "x\n" }]],
  ["Windows line endings, and a lone carriage return", "a\r\nb\r\n", "a\r\nb\rc\r\n", [{ from: 2, count: 1, lines: "b\rc\r\n" }]],
  ["lines that look like git's own", "a\n--- a/0\n+++ b/0\n@@ -1 +1 @@\nz\n", "a\n-- a\ndiff --git a/0 b/0\n\\ No newline at end of file\n@@ -9,9 +9,9 @@\nz\n", [{ from: 2, count: 3, lines: "-- a\ndiff --git a/0 b/0\n\\ No newline at end of file\n@@ -9,9 +9,9 @@\n" }]],
  ["blank lines, and lines with only spaces", "a\n\n\nb\n", "a\n \n\n\t\nb\n", [{ from: 1, count: 0, lines: " \n" }, { from: 3, count: 1, lines: "\t\n" }]],
])("%s", async (_, before, now, places) => {
  const found = await changes(before, now);
  expect(found).toEqual(places);
  expect(withLinesAt(before, found)).toBe(now);
});

test("no setting of the person's changes what is read", async () => {
  const [before, now] = ["a\n\nb\nc\nd\ne\n", "a\n\nB\nc\nd\nE\n"];
  const settings = { "diff.context": "9", "diff.interHunkContext": "9", "diff.noprefix": "true", "diff.mnemonicPrefix": "true", "diff.suppressBlankEmpty": "true", "color.ui": "always", "color.diff": "always", "diff.algorithm": "patience", "diff.indentHeuristic": "true", "diff.wsErrorHighlight": "all", "diff.colorMoved": "zebra", "diff.wordRegex": ".", "diff.external": "false", "diff.relative": "true", "diff.renames": "copies", "diff.srcPrefix": "x/", "diff.dstPrefix": "y/", "diff.ignoreSubmodules": "all", "diff.orderFile": "no-such-file", "core.quotePath": "true", "core.pager": "false", "core.whitespace": "cr-at-eol" };
  expect(await changes(before, now, settings)).toEqual([{ from: 3, count: 1, lines: "B\n" }, { from: 6, count: 1, lines: "E\n" }]);
});

test("a place grows over every change that touches it, and those that then touch become one", () => {
  const version = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
  const mine = [{ from: 2, count: 1, lines: "two\n" }, { from: 5, count: 2, lines: "" }, { from: 9, count: 0, lines: "ten\n" }];
  // Lines 3 and 4 have a change on either side. Between lines 7 and 8 there is none, and at the end of the file there is one.
  expect(linesAt(version, mine, [{ from: 3, count: 2 }])).toEqual([{ from: 2, count: 5, lines: "two\n3\n4\n" }]);
  expect(linesAt(version, mine, [{ from: 7, count: 0 }, { from: 9, count: 1 }])).toEqual([{ from: 7, count: 0, lines: "" }, { from: 9, count: 1, lines: "9\nten\n" }]);
  expect(linesAt(version, mine, [{ from: 0, count: 0 }, { from: 1, count: 1 }])).toEqual([{ from: 1, count: 2, lines: "1\ntwo\n" }]);
  expect(linesAt(version, [], [{ from: 4, count: 1 }])).toEqual([{ from: 4, count: 1, lines: "4\n" }]);
});
