// What accounts holds of one agent's work while the other's files can't be read: counted by the real
// readers, sent by the real sender, kept by the stand-in for accounts.

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { gitRepo, tempRoot } from "../data-layer/fixture.js";
import { counter, names, reply } from "../usage/claude/fixture.js";
import { claudeCodeReader } from "../usage/claude/reader.js";
import { A_DAY, codexFolder, oneReply, uuid, type CodexFolder, type Line } from "../usage/codex/fixture.js";
import { codexReader } from "../usage/codex/reader.js";
import { countUsage } from "../usage/count.js";
import { keepAccount } from "./account-file.js";
import { fakeAccounts } from "./fake-accounts.js";
import { profilePost } from "./post.js";
import { sendTotals } from "./send.js";

let codex: CodexFolder;
beforeEach(() => void (vi.stubEnv("TZ", "UTC"), (codex = codexFolder())));
afterEach(() => (vi.unstubAllEnvs(), codex.remove()));

const DAYS = ["2026-12-19", "2026-12-20", "2026-12-21"];
const WHOLE = { counts: { skills: 1, unplaced: 0 }, repos: { "github.com/ana/tides": 1 }, skills: { grilling: 1 } };
const ID = uuid(0, 1);
/** A file of Codex's in a shape its reader doesn't know. */
const UNKNOWN = [{ timestamp: "2026-12-20T10:00:00Z", type: "header", payload: {} }] as Line[];

/** A connected computer with Claude Code's work in one repo, and one use of a skill, on each of DAYS. */
async function connected() {
  const c = counter();
  const repo = gitRepo(path.join(c.home, "tides"));
  fs.writeFileSync(path.join(repo, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/ana/tides.git\n');
  for (const day of DAYS) {
    const calls = [{ id: `e${day}`, name: "Edit", input: { file_path: path.join(repo, "a.ts") } }, { id: `k${day}`, name: "Skill", input: { skill: "grilling" } }];
    const result = { type: "user", timestamp: `${day}T10:00:01Z`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `k${day}`, content: "ok" }] } };
    c.lead(`s-${day}`, [reply(`r${day}`, `${day}T10:00:00Z`, { calls }), result]);
  }
  const accounts = await fakeAccounts();
  accounts.ticks = { version: 3, repos: ["github.com/ana/tides"], skills: ["grilling"] };
  const folder = tempRoot();
  const { body } = await profilePost()(accounts.origin, "connect", { v: 1, code: accounts.code(), computer: { id: "a".repeat(22), name: "ANA-LAPTOP" } });
  await keepAccount(folder, { key: String(body.key), email: "ana@example.com", origin: accounts.origin });
  const readers = {
    "claude-code": claudeCodeReader({ claudeDir: c.claudeDir, home: c.home, names, touchedTools: ["Edit"], shellTools: [], settings: [], scratch: [] }),
    codex: codexReader({ codexHome: codex.codexHome, home: codex.root, claudeDir: c.claudeDir, scratch: [], sshHost: async (r) => r }),
  };
  return {
    accounts,
    async pass(when: string) {
      const now = () => new Date(when);
      expect(await countUsage({ folder, readers, names, now, log: () => {} })).toBe("counted");
      expect(await sendTotals({ folder, origin: async () => accounts.origin, hasOffice: async () => false, now, log: () => {} })).toMatchObject({ state: "sent" });
      expect(accounts.refusals).toEqual([]);
      const { unreadable } = accounts.totals().at(-1)!;
      return { unreadable, ticksDone: accounts.ticksDone, days: Object.fromEntries([...accounts.days.values()].flatMap((m) => [...m])) };
    },
  };
}

test("a Codex file from months ago that can't be read costs no other day anything, and the page needn't wait for it", async () => {
  codex.write(ID, UNKNOWN, { day: "2026-05-10" });
  const { unreadable, ticksDone, days } = await (await connected()).pass("2026-12-21T12:00:00Z");
  expect(unreadable).toEqual(["codex"]);
  for (const day of DAYS) expect(days[day], day).toMatchObject(WHOLE);
  expect(ticksDone).toBe(3);
});

test("a Codex file that can't be read costs its days their repos and skills, and the page waits for them, also when a newer one can be read", async () => {
  const c = await connected();
  codex.write(ID, UNKNOWN, { day: "2026-12-20" });
  codex.write(uuid(11 * A_DAY), oneReply(uuid(11 * A_DAY), 11 * A_DAY), { day: "2026-12-21" });
  const { unreadable, ticksDone, days } = await c.pass("2026-12-21T12:00:00Z");
  expect(unreadable).toEqual([]);
  expect(days["2026-12-19"]).toMatchObject(WHOLE);
  expect(days["2026-12-20"]).toEqual({ day: "2026-12-20", agents: { "claude-code": expect.objectContaining({ started: 1 }) }, counts: {} });
  expect(days["2026-12-21"]).toMatchObject({ ...WHOLE, agents: { codex: { started: 1 } } });
  expect(ticksDone).toBeUndefined();
  expect((await c.pass("2027-01-18T12:00:00Z")).ticksDone).toBeUndefined();
  expect((await c.pass("2027-01-19T12:00:00Z")).ticksDone).toBe(3);
});

test("a day whose Codex file can't be read says nothing of repos and skills, and the page waits for it: until it can be read, or it has left the page", async () => {
  const c = await connected();
  codex.write(ID, UNKNOWN, { day: "2026-12-20" });
  const first = await c.pass("2026-12-21T12:00:00Z");
  expect(first.days["2026-12-19"]).toMatchObject(WHOLE);
  expect(first.days["2026-12-21"]).toMatchObject(WHOLE);
  expect(first.days["2026-12-20"]).toEqual({ day: "2026-12-20", agents: { "claude-code": expect.objectContaining({ started: 1 }) }, counts: {} });
  expect(first.ticksDone).toBeUndefined();
  // The 20th is the first of the page's 30 days, then the day before it.
  expect((await c.pass("2027-01-18T12:00:00Z")).ticksDone).toBeUndefined();
  const later = await c.pass("2027-01-19T12:00:00Z");
  expect(later).toMatchObject({ unreadable: ["codex"], ticksDone: 3 });
  expect(later.days["2026-12-20"]).not.toHaveProperty("repos");

  // Another file, on a day the page shows: it waits again, and no longer than that file is there.
  const file = codex.write(uuid(0, 2), UNKNOWN, { day: "2027-01-19" });
  expect((await c.pass("2027-01-19T13:00:00Z")).ticksDone).toBeUndefined();
  fs.rmSync(file);
  expect((await c.pass("2027-01-19T14:00:00Z")).ticksDone).toBe(3);
});
