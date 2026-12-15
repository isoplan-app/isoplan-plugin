import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { sessionFolder } from "./session-folder.js";
import { lockPath } from "./wake/lock.js";

test("a command acts for the folder the session's lock names, not the shell's (isoplan-app#466)", async () => {
  const claudeDir = await mkdtemp(path.join(os.tmpdir(), "session-folder-"));
  const lock = lockPath(claudeDir, "s1");
  await mkdir(path.dirname(lock), { recursive: true });
  await writeFile(lock, JSON.stringify({ pid: 1, cwd: "/work/app" }));
  expect(await sessionFolder(claudeDir, { CLAUDE_CODE_SESSION_ID: "s1" }, "/home/me/.claude/isoplan/handoffs/out/abc")).toBe("/work/app");
});

test("with no lock: CLAUDE_PROJECT_DIR, else the shell's folder", async () => {
  const claudeDir = await mkdtemp(path.join(os.tmpdir(), "session-folder-"));
  expect(await sessionFolder(claudeDir, { CLAUDE_CODE_SESSION_ID: "none", CLAUDE_PROJECT_DIR: "/work/app" }, "/elsewhere")).toBe("/work/app");
  expect(await sessionFolder(claudeDir, {}, "/elsewhere")).toBe("/elsewhere");
});
