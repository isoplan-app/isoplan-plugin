import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, expect, test } from "vitest";
import { tempRoot } from "../../data-layer/fixture.js";
import { readCodexRecord } from "../../runner/codex-record.js";
import { recordCodexFiles } from "./files-record.js";
import { programOf, recordRunningCodex } from "./find-codex.js";

const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", windowsHide: true });
afterAll(() => void child.kill());

test("a process's program is found by its full path, and one that isn't running has none", async () => {
  expect(fs.realpathSync((await programOf(child.pid!))!).toLowerCase()).toBe(fs.realpathSync(process.execPath).toLowerCase());
  expect(await programOf(2 ** 22 + 2)).toBeNull();
}, 60000);

test("the running Codex is recorded for Isoplan's app, and looked for again only when it may be another", async () => {
  const claudeDir = tempRoot();
  const home = path.join(claudeDir, "codex home");
  const programs = ["codex.exe", "codex-2.exe"].map((name) => path.join(claudeDir, name));
  for (const program of programs) fs.writeFileSync(program, "");
  const asked: string[] = [];
  const record = (version: string | null, program: string | null) => recordRunningCodex(claudeDir, home, version, async () => (asked.push(String(version)), program));

  expect(await record("0.180.0", programs[0]!)).toEqual({ command: [programs[0]], home });
  expect(await readCodexRecord(claudeDir)).toEqual({ command: [programs[0]], home });
  await recordCodexFiles(claudeDir, home, { plugin: "p", codex: "0.180.0" });
  expect(await record("0.180.0", null)).toEqual({ command: [programs[0]], home });
  expect(asked).toEqual(["0.180.0"]);

  // Codex was updated; its version isn't known; or the program has moved.
  expect(await record("0.181.0", programs[1]!)).toEqual({ command: [programs[1]], home });
  await recordCodexFiles(claudeDir, home, { plugin: "p", codex: "0.181.0" });
  await record(null, programs[1]!);
  fs.rmSync(programs[1]!);
  await record("0.181.0", programs[0]!);
  expect(asked).toEqual(["0.180.0", "0.181.0", "null", "0.181.0"]);

  // What started this process isn't Codex: nothing is recorded over what is.
  expect(await record("0.182.0", process.execPath)).toBeNull();
  expect(await record("0.182.0", null)).toBeNull();
  expect(await readCodexRecord(claudeDir)).toEqual({ command: [programs[0]], home });
});
