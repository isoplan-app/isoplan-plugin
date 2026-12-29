// Where a session's edits are on this computer: for the app alone, in no fact that leaves it.

import { expect, test } from "vitest";
import { attributionCache, createAttribution } from "./attribution.js";
import { editedKey } from "./edited-files.js";
import { fileKey } from "./file-key.js";
import { addFiles } from "./placed-files.js";
import type { FileFact } from "@isoplan/protocol";

const NOW = Date.parse("2026-12-29T10:00:00.000Z");
const where = { toplevel: "/r", commonDir: "/r/.git", branch: "main" };
const placeOf = () => createAttribution({ folder: "/r", where, resolve: async (dir) => (dir.startsWith("/r") ? where : null), projectOf: () => ({ id: "github.com/team/shop", name: "shop" }), rootCommit: () => "root", stat: () => ({ isDir: true, mtimeMs: 0, size: 0 }), realpath: (p) => p, cache: attributionCache(), now: NOW });
const config = { touchedWindowMinutes: 30 };
const touch = (path: string, at: number, name = "Edit") => ({ at, cwd: "/r", name, path });

test("each agent's edit of a file is kept with the path it was made by and when the newest was, by the file's key", async () => {
  const place = placeOf();
  const edits: FileFact[] = [];
  await addFiles(edits, "claude-code:s1:lead", [touch("/r/src/cart.ts", NOW - 5000), touch("/r/./src/cart.ts", NOW - 1000)], ["Edit"], NOW, config, place, true);
  await addFiles(edits, "claude-code:w1", [touch("/r/src/total.ts", NOW - 2000)], ["Edit"], NOW, config, place, true);
  expect([...place.edited]).toEqual([
    [editedKey("claude-code:s1:lead", fileKey("root", "src/cart.ts")), { path: "/r/./src/cart.ts", at: NOW - 1000 }],
    [editedKey("claude-code:w1", fileKey("root", "src/total.ts")), { path: "/r/src/total.ts", at: NOW - 2000 }],
  ]);
  expect(JSON.stringify(edits)).not.toContain("/r/");
});

test("a file that was read, one outside every repo and one from longer ago aren't there", async () => {
  const place = placeOf();
  await addFiles([], "claude-code:s1:lead", [touch("/r/src/cart.ts", NOW - 5000, "Read")], ["Read"], NOW, config, place);
  await addFiles([], "claude-code:s1:lead", [touch("/elsewhere/notes.md", NOW), touch("/r/src/old.ts", NOW - 31 * 60_000)], ["Edit"], NOW, config, place, true);
  expect([...place.edited]).toEqual([]);
});
