import fs from "node:fs";
import fsp from "node:fs/promises";
import { expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { keepAccount, readAccount } from "./account-file.js";
import { computerIdOf } from "./computer-file.js";
import { countingStopped } from "./counting.js";
import { fakeAccounts } from "./fake-accounts.js";
import { profileFiles } from "./folder.js";
import { recordDrivenSession } from "./driven-sessions.js";
import { readHandovers, recordHandover } from "./handovers.js";
import { daysFrom, madeUpCounts, type MadeUp } from "./made-up-counts.js";
import { profilePost } from "./post.js";
import { sendTotals, type SendOptions } from "./send.js";
import { writeWhole } from "./whole-file.js";

const NOW = new Date(2026, 11, 26, 12);
const days = (first: string, n: number, over = {}): MadeUp => ({
  "claude-code": { from: first, days: Object.fromEntries(daysFrom(first, n).map((d) => [d, { tokens: { "claude-opus-5-6": { written: 5, newRead: 6, reRead: 7 } }, repos: { "github.com/ana/tides": 1, "github.com/acme/secret": 1 }, skills: { grilling: 1 }, ...over }])) },
});

/** A connected computer that has counted `made`. */
async function connected(made: MadeUp = days("2026-12-20", 6)) {
  const accounts = await fakeAccounts();
  const folder = tempRoot();
  const files = profileFiles(folder);
  const post = profilePost();
  const connect = async () => {
    const answer = await post(accounts.origin, "connect", { v: 1, code: accounts.code(), computer: { id: await computerIdOf(folder), name: "ANA-LAPTOP" } });
    await keepAccount(folder, { key: String(answer.body.key), email: "ana@example.com", origin: accounts.origin });
    accounts.requests.length = 0;
  };
  await connect();
  const count = async (next: MadeUp, at = NOW) => {
    const { totals, history } = madeUpCounts(next, at);
    await writeWhole(files.totals, totals);
    await writeWhole(files.history, history);
  };
  await count(made);
  const logged: string[] = [];
  const pass = (over: Partial<SendOptions> = {}) => sendTotals({ folder, origin: async () => accounts.origin, hasOffice: async () => false, log: (l) => void logged.push(l), now: () => NOW, ...over });
  const key = (await readAccount(folder))!.key;
  /** The days each totals request carried. */
  const sentDays = () => accounts.totals().map((r) => r.days.length);
  const kept = () => [...accounts.days.values()].flatMap((m) => [...m.values()]);
  return { accounts, folder, files, connect, count, pass, logged, key, sentDays, kept };
}

test("a pass asks first, sends every day once, and the next one only asks", async () => {
  const s = await connected();
  s.accounts.ticks = { version: 3, repos: ["github.com/ana/tides"], skills: [] };
  s.accounts.nextSeconds = 900;
  expect(await s.pass()).toEqual({ state: "sent", nextSeconds: 900 });
  expect(s.sentDays()).toEqual([0, 6]);
  expect(s.kept()).toHaveLength(6);
  expect(s.kept().every((d) => d.repos!["github.com/ana/tides"] === 1)).toBe(true);
  expect(s.accounts.ticksDone).toBe(3);
  expect(await s.pass()).toEqual({ state: "sent", nextSeconds: 900 });
  expect(s.sentDays()).toEqual([0, 6, 0]);
  expect(s.accounts.refusals).toEqual([]);
});

test("only a day that changed is sent again", async () => {
  const s = await connected();
  await s.pass();
  const more = days("2026-12-20", 6);
  more["claude-code"]!.days["2026-12-25"]!.started = 9;
  await s.count(more);
  await s.pass();
  expect(s.accounts.totals().at(-1)!.days.map((d) => d.day)).toEqual(["2026-12-25"]);
});

test("while the profile is off nothing but the question is sent, and everything goes once it is on", async () => {
  const s = await connected();
  s.accounts.on = false;
  expect(await s.pass()).toMatchObject({ state: "off" });
  await s.pass();
  expect(s.sentDays()).toEqual([0, 0]);
  s.accounts.on = true;
  await s.pass();
  expect(s.kept()).toHaveLength(6);
});

test("days sent just as the profile is turned off aren't taken as accepted", async () => {
  const s = await connected();
  s.accounts.before = (_route, body) => void ((body.days as unknown[]).length && (s.accounts.on = false));
  expect(await s.pass()).toMatchObject({ state: "off" });
  expect(s.kept()).toEqual([]);
  s.accounts.before = null;
  s.accounts.on = true;
  await s.pass();
  expect(s.kept()).toHaveLength(6);
});

test("ticks changed between passes, or in the middle of one, end with every day holding counts for the new names alone", async () => {
  const s = await connected(days("2026-10-01", 80));
  s.accounts.ticks = { version: 1, repos: ["github.com/ana/tides"], skills: [] };
  let part = 0;
  s.accounts.before = (_route, body) => {
    if ((body.days as unknown[]).length && ++part === 2) s.accounts.ticks = { version: 2, repos: [], skills: ["Grilling"] };
  };
  expect(await s.pass()).toMatchObject({ state: "sent" });
  expect(s.accounts.ticksDone).toBe(2);
  expect(s.kept()).toHaveLength(80);
  for (const d of s.kept()) expect([d.repos, d.skills]).toEqual([{}, { Grilling: 1 }]);
  s.accounts.before = null;
  s.accounts.ticks = { version: 3, repos: ["github.com/ana/tides"], skills: [] };
  await s.pass();
  for (const d of s.kept()) expect([d.repos, d.skills]).toEqual([{ "github.com/ana/tides": 1 }, {}]);
});

test("a pass cut short goes on from the parts accounts accepted, at the wait accounts last asked for", async () => {
  const s = await connected(days("2026-10-01", 80));
  s.accounts.nextSeconds = 1800;
  let part = 0;
  s.accounts.before = (_route, body) => ((body.days as unknown[]).length && ++part === 2 ? { status: 503 } : undefined);
  expect(await s.pass()).toEqual({ state: "later", nextSeconds: 1800 });
  // Accounts was told of no complete day: it would show the ones it lacks as empty.
  expect(s.accounts.totals().map((r) => r.completeFrom)).toEqual([{}, {}, {}]);
  s.accounts.before = null;
  s.accounts.requests.length = 0;
  expect(await s.pass()).toMatchObject({ state: "sent" });
  expect(s.sentDays()).toEqual([0, 31, 18]);
  expect(s.accounts.totals().map((r) => r.completeFrom)).toEqual([{}, {}, { "claude-code": "2026-10-01" }]);
  expect(s.kept()).toHaveLength(80);
});

test("a refusal, too many requests, a server's trouble, an answer it can't read and no network all wait for the next pass, with the key and the counts kept", async () => {
  const s = await connected();
  const answers: { status: number; body?: unknown }[] = [{ status: 400, body: { error: "bad-request", message: "no" } }, { status: 413 }, { status: 429, body: { error: "slow-down" } }, { status: 500 }, { status: 502, body: "<html>" }, { status: 200, body: { on: true } }];
  for (const answer of answers) {
    s.accounts.before = () => answer;
    s.accounts.requests.length = 0;
    expect(await s.pass()).toEqual({ state: "later", nextSeconds: 3600 });
    expect(s.accounts.requests).toHaveLength(1);
  }
  expect(await s.pass({ post: () => Promise.reject(new TypeError("fetch failed")) })).toEqual({ state: "later", nextSeconds: 3600 });
  expect((await readAccount(s.folder))!.key).toBe(s.key);
  s.accounts.before = null;
  expect(await s.pass()).toMatchObject({ state: "sent" });
});

test("a computer removed on the page, or a key accounts doesn't know, loses its key alone and goes on counting", async () => {
  for (const code of ["computer-removed", "unknown-key", "a-code-from-later"]) {
    const s = await connected();
    s.accounts.before = () => ({ status: 401, body: { error: code } });
    expect(await s.pass()).toMatchObject({ state: "not-connected" });
    expect(await readAccount(s.folder)).toBeNull();
    expect(await countingStopped(s.folder)).toBe(false);
    for (const kept of [s.files.totals, s.files.history, s.files.computer]) expect(fs.existsSync(kept)).toBe(true);
    // And never asks with it again.
    s.accounts.requests.length = 0;
    await s.pass();
    expect(s.accounts.requests).toEqual([]);
  }
});

test("a deleted profile deletes the key and everything counted, and stops the counting until connected again", async () => {
  const s = await connected();
  await recordHandover(s.folder, "sent", "h1", NOW);
  await recordDrivenSession(s.folder, "claude-code:s1", NOW);
  await s.pass();
  s.accounts.end(s.key, "profile-deleted");
  expect(await s.pass()).toMatchObject({ state: "not-connected" });
  expect(fs.readdirSync(s.folder)).toEqual(["stopped.json"]);
  expect(await countingStopped(s.folder)).toBe(true);
  // A handover isn't recorded, and a count that was being written meanwhile goes at the next pass.
  await recordHandover(s.folder, "sent", "h2", NOW);
  expect(await readHandovers(s.folder)).toBeNull();
  await s.count(days("2026-12-20", 6));
  await s.pass();
  expect(fs.readdirSync(s.folder)).toEqual(["stopped.json"]);
  // With nothing left, the passes that follow write nothing, not even a lock.
  const written = vi.spyOn(fsp, "writeFile");
  await s.pass();
  expect(written).not.toHaveBeenCalled();
  written.mockRestore();
});

test("a key ended just as the person connects again leaves the new one, and its counts, alone", async () => {
  const s = await connected();
  s.accounts.end(s.key, "profile-deleted");
  const real = profilePost();
  await s.pass({
    post: async (...args) => {
      const answer = await real(...args);
      await s.connect();
      return answer;
    },
  });
  expect(s.accounts.isLive((await readAccount(s.folder))!.key)).toBe(true);
  expect(fs.existsSync(s.files.totals)).toBe(true);
  expect(await countingStopped(s.folder)).toBe(false);
});

test("connected again, every day is sent again, since the new connection may hold none", async () => {
  const s = await connected();
  await s.pass();
  await s.connect();
  await s.pass();
  expect(s.sentDays()).toEqual([0, 6]);
});

test("the key goes only to the address that gave it", async () => {
  const [s, other] = [await connected(), await fakeAccounts()];
  expect(await s.pass({ origin: async () => other.origin })).toMatchObject({ state: "not-connected" });
  s.accounts.before = () => ({ status: 307, headers: { location: `${other.origin}/computer/v1/totals` } });
  expect(await s.pass()).toMatchObject({ state: "later" });
  expect(other.requests).toEqual([]);
  expect((await readAccount(s.folder))!.key).toBe(s.key);
});

test("totals not counted today claim nothing: the days since would read as empty", async () => {
  const s = await connected();
  await s.count(days("2026-12-20", 4), new Date(2026, 11, 24, 12));
  expect(await s.pass()).toMatchObject({ state: "sent" });
  expect(s.accounts.totals()).toEqual([{ v: 1, today: "2026-12-26", completeFrom: {}, unreadable: [], days: [] }]);
});

test("handovers and conflicts are counted only with an office", async () => {
  const s = await connected();
  await recordHandover(s.folder, "taken", "h1", NOW);
  await s.pass({ hasOffice: async () => true });
  expect(s.kept().find((d) => d.day === "2026-12-26")!.counts).toMatchObject({ handoversSent: 0, handoversTaken: 1, conflicts: 0 });
  expect(s.accounts.totals().at(-1)!.completeFrom.handovers).toBe("2026-12-26");
});

test("a pass never rejects, and nothing it logs holds a key, a name or a path", async () => {
  const s = await connected();
  s.accounts.ticks = { version: 3, repos: ["github.com/ana/tides"], skills: ["grilling"] };
  await s.pass();
  s.accounts.before = () => ({ status: 400, body: { error: "github.com/ana/tides", message: s.key } });
  await s.pass();
  s.accounts.before = null;
  expect(await s.pass({ post: () => Promise.reject(Object.assign(new Error(`${s.folder} ${s.key}`), { code: "ECONNREFUSED" })) })).toMatchObject({ state: "later" });
  expect(await s.pass({ hasOffice: () => Promise.reject(new Error(s.folder)) })).toMatchObject({ state: "later" });
  s.accounts.end(s.key, "computer-removed");
  await s.pass();
  expect(s.logged.length).toBeGreaterThanOrEqual(5);
  const text = s.logged.join("\n");
  for (const secret of [s.key, "tides", "grilling", "secret", "ana@", "ANA-LAPTOP", s.folder]) expect(text).not.toContain(secret);
});
