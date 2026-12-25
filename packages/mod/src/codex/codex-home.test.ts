import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { codexHomeOf } from "./codex-home.js";

test("one CODEX_HOME is one folder, however it is written", () => {
  const root = fs.realpathSync.native(tempRoot());
  const home = path.join(root, "Codex-Home");
  fs.mkdirSync(home);
  const spellings = [home, `${home}${path.sep}`, path.join(root, "x", "..", "Codex-Home"), ...(process.platform === "win32" ? [home.replaceAll("\\", "/"), home.toLowerCase()] : [])];
  for (const CODEX_HOME of spellings) expect(codexHomeOf({ CODEX_HOME }, "/none"), CODEX_HOME).toBe(home);
  expect(codexHomeOf({}, root)).toBe(path.join(root, ".codex"));
  expect(codexHomeOf({ CODEX_HOME: "" }, root)).toBe(path.join(root, ".codex"));
});
