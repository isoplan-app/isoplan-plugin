// What accounts holds in the end, where this computer's days changed under it: counted by the real
// reader, sent by the real sender, kept by the stand-in for accounts.

import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { names } from "../usage/claude/fixture.js";
import { codexFolder, uuid } from "../usage/codex/fixture.js";
import { codexReader } from "../usage/codex/reader.js";
import { countUsage } from "../usage/count.js";
import { keepAccount } from "./account-file.js";
import { fakeAccounts } from "./fake-accounts.js";
import { profilePost } from "./post.js";
import { sendTotals } from "./send.js";

afterEach(() => void vi.unstubAllEnvs());

async function connected() {
  const codex = codexFolder();
  const accounts = await fakeAccounts();
  const folder = tempRoot();
  const { body } = await profilePost()(accounts.origin, "connect", { v: 1, code: accounts.code(), computer: { id: "a".repeat(22), name: "ANA-LAPTOP" } });
  await keepAccount(folder, { key: String(body.key), email: "ana@example.com", origin: accounts.origin });
  const id = uuid(0, 1);
  const line = (timestamp: string, type: string, payload: object) => ({ timestamp, type, payload });
  const reply = (at: string, n: number, output: number) => line(at, "token_usage_record", { thread_id: id, turn_id: "t", response_id: `r${n}`, usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: output, reasoning_output_tokens: 0, total_tokens: 1 + output } });
  const lines = [line("2026-12-20T18:00:00Z", "session_meta", { id, session_id: id, timestamp: "2026-12-20T18:00:00Z", cwd: "/work/none", originator: "codex-tui", cli_version: "0.180.0", source: "cli", thread_source: "user" }), reply("2026-12-20T18:00:01Z", 1, 1000)];
  const write = () => codex.write(id, lines as never, { day: "2026-12-20" });
  write();
  const pass = async (now: Date, counts = true) => {
    const read = codexReader({ homes: async () => [{ path: codex.codexHome }], home: codex.root, claudeDir: folder, scratch: [], sshHost: async (r) => r });
    expect(await countUsage({ folder, readers: counts ? { codex: read } : {}, names, now: () => now, log: () => {} })).toBe("counted");
    expect(await sendTotals({ folder, origin: async () => accounts.origin, hasOffice: async () => false, now: () => now, log: () => {} })).toMatchObject({ state: "sent" });
  };
  const held = () => {
    const days = [...accounts.days.values()].flatMap((m) => [...m.values()]).flatMap((d) => d.agents.codex ?? []);
    return { sessions: days.reduce((n, d) => n + d.started, 0), active: days.filter((d) => d.active).length, written: days.reduce((n, d) => n + d.tokens.reduce((m, t) => m + t.written, 0), 0) };
  };
  return { accounts, pass, held, more: () => (lines.push(reply("2026-12-21T01:00:00Z", 2, 5)), write()), remove: codex.remove };
}

test("a session carried on in another time zone is held once, on the days it has there", async () => {
  vi.stubEnv("TZ", "Europe/London");
  const c = await connected();
  await c.pass(new Date("2026-12-20T20:00:00Z"));
  expect(c.held()).toEqual({ sessions: 1, active: 1, written: 1000 });
  vi.stubEnv("TZ", "Asia/Tokyo");
  c.more();
  await c.pass(new Date("2026-12-21T02:00:00Z"));
  expect(c.held()).toEqual({ sessions: 1, active: 1, written: 1005 });
  // Put right once: nothing goes again.
  const asked = c.accounts.requests.length;
  await c.pass(new Date("2026-12-21T03:00:00Z"));
  expect(c.accounts.requests.slice(asked).map((r) => (r.body.days as unknown[]).length)).toEqual([0]);
  expect(c.accounts.refusals).toEqual([]);
  c.remove();
});

test("a config folder that leaves Codex to the default one takes back what it had sent of it", async () => {
  vi.stubEnv("TZ", "UTC");
  const c = await connected();
  await c.pass(new Date("2026-12-20T20:00:00Z"));
  await c.pass(new Date("2026-12-20T21:00:00Z"), false);
  expect(c.held()).toEqual({ sessions: 0, active: 0, written: 0 });
  expect(c.accounts.totals().at(-1)!.completeFrom).toEqual({});
  expect(c.accounts.refusals).toEqual([]);
  c.remove();
});
