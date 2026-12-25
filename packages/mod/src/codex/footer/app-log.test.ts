import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { appLogFile } from "./app-log.js";

test("the app's log is named as a person can open it, wherever Isoplan's folder is", () => {
  const home = path.join(os.tmpdir(), "sam");
  expect(appLogFile({}, home)).toBe("~/.claude/isoplan/logs/runner.log");
  expect(appLogFile({ CLAUDE_CONFIG_DIR: path.join(home, "claude") }, home)).toBe("~/claude/isoplan/logs/runner.log");
  const elsewhere = path.join(os.tmpdir(), "claude");
  expect(appLogFile({ CLAUDE_CONFIG_DIR: elsewhere }, home)).toBe(path.join(elsewhere, "isoplan", "logs", "runner.log"));
});
