// What an app that was killed while it compared two files leaves in the temp folder: the file's content is in it.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { TEMP_PREFIX } from "./git-apart.js";
import { removeLeftBehind } from "./left-behind.js";

test("a folder that no comparison can be using any more is removed, with what git wrote in it, and nothing else is", async () => {
  const tmp = tempRoot();
  const HOUR = 3600;
  const folder = (name: string, hoursAgo: number) => {
    const object = path.join(tmp, name, "objects", "ab", "cdef");
    fs.mkdirSync(path.dirname(object), { recursive: true });
    fs.writeFileSync(object, "the file's content", { mode: 0o444 }); // as git leaves one
    const at = Date.now() / 1000 - hoursAgo * HOUR;
    fs.utimesSync(path.join(tmp, name), at, at);
  };
  folder(`${TEMP_PREFIX}killed`, 2);
  folder(`${TEMP_PREFIX}going-on`, 0);
  folder("someone-elses", 200);
  await removeLeftBehind(tmp);
  expect(fs.readdirSync(tmp).sort()).toEqual([`${TEMP_PREFIX}going-on`, "someone-elses"]);
  await removeLeftBehind(path.join(tmp, "no-such-folder"));
});
