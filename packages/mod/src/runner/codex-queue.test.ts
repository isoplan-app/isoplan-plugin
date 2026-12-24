// Queueing a line with Codex's own command, a stand-in for it here.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { createCodexQueue } from "./codex-queue.js";
import { codexRecordPath, readCodexRecord, writeCodexRecord } from "./codex-record.js";

/** A Codex that writes down what it was run with, and ends with `code`. */
function standIn(code = 0) {
  const dir = tempRoot();
  const script = path.join(dir, "codex.js");
  const ran = path.join(dir, "ran.json");
  fs.writeFileSync(script, `require("fs").writeFileSync(${JSON.stringify(ran)}, JSON.stringify([process.argv.slice(2), process.env.CODEX_HOME])); if (${code}) console.error("first\\nno session t1 here"); process.exit(${code});`);
  return { dir, record: { command: [process.execPath, script], home: path.join(dir, "codex-home") }, ran: () => JSON.parse(fs.readFileSync(ran, "utf8")) as unknown };
}

test("a line is queued whole, whatever is in it, in the person's own Codex folder", async () => {
  const codex = standIn();
  const line = `Isoplan: check "a b".ts & $HOME; it's 100% %PATH%`;
  expect(await createCodexQueue({ codex: async () => codex.record, log: () => {} })("t1", line)).toBe(true);
  expect(codex.ran()).toEqual([["queue", "--thread", "t1", "--message", line], codex.record.home]);
});

test("a Codex that refuses, or isn't known here, is said in the log and answered no", async () => {
  const logged: string[] = [];
  const log = (text: string) => void logged.push(text);
  expect(await createCodexQueue({ codex: async () => standIn(1).record, log })("t1", "x")).toBe(false);
  expect(await createCodexQueue({ codex: async () => null, log })("t1", "x")).toBe(false);
  expect(await createCodexQueue({ codex: async () => ({ command: [path.join(tempRoot(), "gone")], home: tempRoot() }), log })("t1", "x")).toBe(false);
  expect(logged).toEqual([expect.stringContaining("no session t1 here"), expect.stringContaining("isn't known here where Codex is"), expect.stringContaining("couldn't tell the agent")]);
});

test("the record is read back as written; one that names no program that can be started is none", async () => {
  const claudeDir = tempRoot();
  expect(await readCodexRecord(claudeDir)).toBeNull();
  const { record } = standIn();
  await writeCodexRecord(claudeDir, record);
  expect(await readCodexRecord(claudeDir)).toEqual(record);
  for (const command of [[], ["codex"], [path.join(claudeDir, "codex.cmd")], "codex"]) {
    fs.writeFileSync(codexRecordPath(claudeDir), JSON.stringify({ command, home: record.home }));
    expect(await readCodexRecord(claudeDir)).toBeNull();
  }
});
