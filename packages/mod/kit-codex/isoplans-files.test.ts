// Looking through what Isoplan keeps, as its app writes there.

import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../src/data-layer/fixture.js";
import { filesHolding } from "./isoplans-files.js";

afterEach(() => void vi.restoreAllMocks());

test("a file that is moved over another one meanwhile is found where it went", () => {
  const claudeDir = tempRoot();
  const kept = path.join(claudeDir, "isoplan", "a.json");
  const beside = path.join(claudeDir, "isoplan", "a.json.tmp");
  fs.mkdirSync(path.dirname(kept));
  fs.writeFileSync(kept, "before");
  fs.writeFileSync(beside, "what Adam wrote");
  const stat = fs.statSync;
  // The app moves it once the old one has been read.
  vi.spyOn(fs, "statSync").mockImplementation(((file: string) => (file === beside && fs.existsSync(beside) && fs.renameSync(beside, kept), stat(file))) as typeof fs.statSync);
  expect(filesHolding(claudeDir, "what Adam wrote")).toEqual([kept]);
  expect(filesHolding(claudeDir, "never written")).toEqual([]);
});
