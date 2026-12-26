// Whether a session is a copy of a colleague's, from a transcript and a record on disk as Claude Code
// 2.1.358 and the runner write them.

import fs from "node:fs";
import path from "node:path";
import { beforeEach, expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { colleagueSessionsPath, createColleagueSessions } from "./colleague-sessions.js";
import { ownerInCopy } from "./copied-session.js";

let claudeDir: string;
beforeEach(() => void (claudeDir = tempRoot()));

const record = () => createColleagueSessions({ file: colleagueSessionsPath(claudeDir), log: () => {} }).add({ session: "sams", server: "wss://a", owner: "Adam", at: "2026-12-25T10:00:00.000Z" });
const said = (type: "user" | "assistant", more: object = {}) => ({ type, message: { role: type, content: "x" }, ...more });
function transcript(session: string, ...lines: object[]) {
  const dir = path.join(claudeDir, "projects", "C--w-shop");
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${session}.jsonl`), lines.map((l) => JSON.stringify({ sessionId: session, ...l }) + "\n").join(""));
}

test("a copy made with --fork-session or /branch is known by the lines copied into it, and the colleague's session itself by the record", async () => {
  await record();
  transcript("fork", said("user"), said("assistant", { requestSessionId: "sams" }), said("user"));
  transcript("branch", said("user", { forkedFrom: { sessionId: "sams", messageUuid: "m" } }), said("user"));
  expect(await ownerInCopy("fork", claudeDir)).toBe("Adam");
  expect(await ownerInCopy("branch", claudeDir)).toBe("Adam");
  expect(await ownerInCopy("sams", claudeDir)).toBe("Adam");
});

test("an ordinary session, and a copy of one, is no colleague's; nor is any while this computer opened none", async () => {
  transcript("fork", said("user"), said("assistant", { requestSessionId: "sams" }));
  expect(await ownerInCopy("fork", claudeDir)).toBe(null);
  await record();
  transcript("mine", said("user", { message: { role: "user", content: '"requestSessionId":"sams"' } }), said("assistant", { requestSessionId: "mine" }));
  transcript("copy-of-mine", said("user"), said("assistant", { requestSessionId: "mine" }));
  expect(await ownerInCopy("mine", claudeDir)).toBe(null);
  expect(await ownerInCopy("copy-of-mine", claudeDir)).toBe(null);
});

test("a transcript Claude Code is only starting to write is waited for", async () => {
  await record();
  const asked = ownerInCopy("fork", claudeDir);
  await new Promise((r) => setTimeout(r, 120));
  transcript("fork", said("user"));
  await new Promise((r) => setTimeout(r, 120));
  transcript("fork", said("assistant", { requestSessionId: "sams" }));
  expect(await asked).toBe("Adam");
  expect(await ownerInCopy("never-written", claudeDir, 100)).toBe(null);
});

test("while the record can't be read, whether a session is a copy isn't answered, so it is asked again", async () => {
  await record();
  transcript("fork", said("user"), said("assistant", { requestSessionId: "sams" }));
  const file = colleagueSessionsPath(claudeDir);
  // A folder in its place can't be read as a file, as one another program holds can't.
  fs.renameSync(file, `${file}.away`);
  fs.mkdirSync(file);
  await expect(ownerInCopy("fork", claudeDir)).rejects.toThrow();
  fs.rmdirSync(file);
  fs.renameSync(`${file}.away`, file);
  expect(await ownerInCopy("fork", claudeDir)).toBe("Adam");
});
