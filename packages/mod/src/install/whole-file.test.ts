import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { writeWhole } from "./whole-file.js";

afterEach(() => void vi.restoreAllMocks());

const refused = (code: string) => Object.assign(new Error(`${code}: operation not permitted`), { code });

test.each(["EPERM", "EBUSY", "EACCES"])("a file Windows won't have replaced for a moment (%s) is tried again", async (code) => {
  const file = path.join(tempRoot(), "a", "file.md");
  vi.spyOn(fs, "rename").mockRejectedValueOnce(refused(code)).mockRejectedValueOnce(refused(code));
  await writeWhole(file, "text");
  expect(await fs.readFile(file, "utf8")).toBe("text");
});

test("one it never will is left as it was, with nothing beside it", async () => {
  const file = path.join(tempRoot(), "file.md");
  await fs.writeFile(file, "before");
  vi.spyOn(fs, "rename").mockRejectedValue(refused("EPERM"));
  await expect(writeWhole(file, "after")).rejects.toThrow("EPERM");
  expect(await fs.readFile(file, "utf8")).toBe("before");
  expect(await fs.readdir(path.dirname(file))).toEqual(["file.md"]);
});
