// The file that says where the runner's pipe is. Every hook and every Codex session of this computer reads
// it, and on Windows whoever reads a file can keep it from being replaced for that moment.

import fs from "node:fs/promises";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { readPipeInfo, writePipeInfo } from "./pipe.js";

afterEach(() => void vi.restoreAllMocks());

test("a runner that starts again says where its pipe is, also when the file is being read just then", async () => {
  const claudeDir = tempRoot();
  await writePipeInfo(claudeDir, { address: "before", token: "t1" });
  vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" }));
  await writePipeInfo(claudeDir, { address: "after", token: "t2" });
  expect(await readPipeInfo(claudeDir)).toEqual({ address: "after", token: "t2" });
});
