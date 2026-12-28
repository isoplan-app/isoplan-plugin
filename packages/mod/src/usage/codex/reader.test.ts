import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { A_DAY, at, codexFolder, DAY, event, head, item, line, NEXT_DAY, oneReply, record, said, subagentHead, tokenCount, turnStart, uuid, type CodexFolder, type Line } from "./fixture.js";

const ID = uuid(0, 1);
const TURN = uuid(0, 2);
const ONE = { written: 10, newRead: 40, reRead: 60 };

let codex: CodexFolder;
beforeEach(() => void (codex = codexFolder()));
afterEach(() => codex.remove());

describe("where a session's file is", () => {
  test("plain, compressed or archived, it counts the same", async () => {
    codex.write(uuid(0, 1), oneReply(uuid(0, 1), 0));
    codex.write(uuid(0, 2), oneReply(uuid(0, 2), 0), { compressed: true });
    codex.write(uuid(0, 3), oneReply(uuid(0, 3), 0), { archived: true });
    codex.write(uuid(0, 4), oneReply(uuid(0, 4), 0), { archived: true, compressed: true });
    const { days, completeFrom, readable, unread } = await codex.count();
    expect({ completeFrom, readable, unread }).toEqual({ completeFrom: DAY, readable: true, unread: undefined });
    expect(days[DAY]).toMatchObject({ started: 4, active: 4, tokens: { "gpt-6-sol": { written: 40, newRead: 160, reRead: 240 } } });
  });

  test("a file kept both plain and compressed counts once, as the plain one says", async () => {
    codex.write(ID, oneReply(ID, 0, [1, 0, 1]), { compressed: true });
    codex.write(ID, oneReply(ID, 0));
    expect((await codex.count()).days[DAY]).toMatchObject({ started: 1, tokens: { "gpt-6-sol": ONE } });
  });

  test("archiving, compressing and deleting a counted file change nothing", async () => {
    const plain = codex.write(ID, oneReply(ID, 0));
    const first = await codex.count();
    fs.rmSync(plain);
    const archived = codex.write(ID, oneReply(ID, 0), { archived: true });
    const second = await codex.count(first);
    fs.rmSync(archived);
    const compressed = codex.write(ID, oneReply(ID, 0), { compressed: true });
    const third = await codex.count(second);
    fs.rmSync(compressed);
    const fourth = await codex.count(third);
    for (const { days, completeFrom } of [second, third, fourth]) expect({ days, completeFrom }).toEqual({ days: first.days, completeFrom: DAY });
  });

  test("a file written anew under its old modified time is read again, in place of what it was", async () => {
    const file = codex.write(ID, oneReply(ID, 0));
    const then = new Date(2026, 4, 26);
    fs.utimesSync(file, then, then);
    const first = await codex.count();
    codex.write(ID, oneReply(ID, 0, [2000, 0, 300]));
    fs.utimesSync(file, then, then);
    expect((await codex.count(first)).days[DAY]).toMatchObject({ started: 1, tokens: { "gpt-6-sol": { written: 300, newRead: 2000, reRead: 0 } } });
  });

  test("an unchanged file isn't opened again", async () => {
    codex.write(ID, oneReply(ID, 0), { compressed: true });
    const first = await codex.count();
    const unzip = () => {
      throw new Error("opened");
    };
    expect((await codex.count(first, { unzip })).days).toEqual(first.days);
  });

  test("a count out of time goes on from the files it read", async () => {
    for (let i = 1; i <= 3; i++) codex.write(uuid(0, i), oneReply(uuid(0, i), 0));
    let known: Awaited<ReturnType<CodexFolder["count"]>> | undefined;
    for (let i = 1; i <= 3; i++) {
      let asked = 0;
      known = await codex.count(known, {}, () => ++asked > 1);
      expect(known.days[DAY]!.started).toBe(i);
    }
  });

  test("with no Codex on the computer there is nothing to count from", async () => {
    const { completeFrom, readable, days } = await codex.count();
    expect({ completeFrom, readable, days }).toEqual({ completeFrom: null, readable: true, days: {} });
  });
});

describe("tokens", () => {
  test("a reply's record counts, and the running total beside it doesn't count it again", async () => {
    codex.write(ID, [...oneReply(ID, 0), ...turnStart(1, TURN), said(1), record(1, ID, TURN, "r2", [200, 0, 5]), tokenCount(1, [300, 60, 15], [200, 0, 5])]);
    expect((await codex.count()).days[DAY]!.tokens).toEqual({ "gpt-6-sol": { written: 15, newRead: 240, reRead: 60 } });
  });

  test("a record written twice counts once, and another thread's not at all", async () => {
    const mine = record(1, ID, TURN, "r2", [100, 60, 10], { model: "gpt-6-luna" });
    codex.write(ID, [head(ID, 0), ...turnStart(1, TURN), said(1), mine, mine, record(1, uuid(0, 9), TURN, "r3", [999, 0, 999])]);
    expect((await codex.count()).days[DAY]!.tokens).toEqual({ "gpt-6-luna": ONE });
  });

  test("tokens written to the cache are part of the input, unless the total says they came on top", async () => {
    const usage = { input_tokens: 100, cached_input_tokens: 60, cache_write_input_tokens: 30, output_tokens: 10 };
    codex.write(ID, [head(ID, 0), ...turnStart(0, TURN), record(0, ID, TURN, "r1", [0, 0, 0], { usage: { ...usage, total_tokens: 110 } })]);
    codex.write(uuid(0, 5), [head(uuid(0, 5), 0), ...turnStart(0, TURN), record(0, uuid(0, 5), TURN, "r1", [0, 0, 0], { model: "on-top", usage: { ...usage, total_tokens: 140 } })]);
    expect((await codex.count()).days[DAY]!.tokens).toEqual({ "gpt-6-sol": ONE, "on-top": { ...ONE, newRead: 70 } });
  });

  // 0.130 has no records, sends totals again, and starts a turn with none.
  test("before records, each move of the running total is a reply", async () => {
    codex.write(ID, [
      head(ID, 0, { cli_version: "0.130.0", session_id: undefined }),
      ...turnStart(0, TURN),
      event(0, "token_count", { info: null }),
      said(0),
      tokenCount(0, [100, 60, 10], [100, 60, 10]),
      event(0, "task_complete"),
      ...turnStart(1, uuid(1)),
      tokenCount(1, [100, 60, 10], [100, 60, 10]),
      said(1),
      tokenCount(1, [300, 60, 15], [200, 0, 5]),
      tokenCount(1, [300, 60, 15], [200, 0, 5]),
    ]);
    expect((await codex.count()).days[DAY]).toMatchObject({ started: 1, tokens: { "gpt-6-sol": { written: 15, newRead: 240, reRead: 60 } } });
  });

  test("a session begun before records and resumed after counts each reply once", async () => {
    const lines = [head(ID, 0, { cli_version: "0.147.0" }), ...turnStart(0, TURN), said(0), tokenCount(0, [100, 60, 10], [100, 60, 10])];
    const later = uuid(5);
    codex.write(ID, [...lines, ...turnStart(5, later), said(5), record(5, ID, later, "r1", [200, 0, 5]), tokenCount(5, [300, 60, 15], [200, 0, 5])]);
    expect((await codex.count()).days[DAY]).toMatchObject({ started: 1, active: 1, tokens: { "gpt-6-sol": { written: 15, newRead: 240, reRead: 60 } } });
  });

  test("a compaction's reply counts, and its estimate of what is left doesn't", async () => {
    const estimate = event(1, "token_count", { info: { total_token_usage: { input_tokens: 300, cached_input_tokens: 60, output_tokens: 15, total_tokens: 315 }, last_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, total_tokens: 4000 } } });
    codex.write(ID, [...oneReply(ID, 0), event(1, "task_started", { turn_id: TURN }), said(1), record(1, ID, TURN, "r2", [200, 0, 5]), line(1, "compacted", {}), ...turnStart(1, TURN).slice(1), estimate]);
    codex.write(uuid(0, 7), [head(uuid(0, 7), 0, { cli_version: "0.147.0" }), ...turnStart(0, TURN, "old"), said(0), tokenCount(0, [300, 60, 15], [300, 60, 15]), estimate]);
    expect((await codex.count()).days[DAY]!.tokens).toEqual({ "gpt-6-sol": { written: 15, newRead: 240, reRead: 60 }, old: { written: 15, newRead: 240, reRead: 60 } });
  });

  test("an approval review's usage told to its parent isn't the parent's", async () => {
    codex.write(ID, [...oneReply(ID, 0), event(1, "raw_response_completed", { guardian: {}, token_usage: { input_tokens: 999, output_tokens: 999 } })]);
    expect((await codex.count()).days[DAY]!.tokens).toEqual({ "gpt-6-sol": ONE });
  });
});

describe("sessions", () => {
  test("one resumed the next day started once and was active on both", async () => {
    codex.write(ID, oneReply(ID, 0));
    const first = await codex.count();
    const turn = uuid(A_DAY);
    codex.write(ID, [...oneReply(ID, 0), ...turnStart(A_DAY, turn), said(A_DAY), record(A_DAY, ID, turn, "r2", [5, 0, 5])]);
    const { days } = await codex.count(first);
    expect([days[DAY]!.started, days[DAY]!.active, days[NEXT_DAY]!.started, days[NEXT_DAY]!.active]).toEqual([1, 1, 0, 1]);
    expect(days[NEXT_DAY]!.tokens).toEqual({ "gpt-6-sol": { written: 5, newRead: 5, reRead: 0 } });
  });

  test("a day is this computer's, not UTC's", async () => {
    const late = new Date(2026, 11, 10, 23, 59, 30).toISOString();
    const early = new Date(2026, 11, 11, 0, 0, 30).toISOString();
    const [first, ...rest] = oneReply(ID, 0);
    codex.write(ID, [{ ...first!, payload: { ...first!.payload, timestamp: late } }, ...rest.map((l) => ({ ...l, timestamp: early }))]);
    const { days } = await codex.count();
    expect([days[DAY]!.started, days[DAY]!.active, days[NEXT_DAY]!.active]).toEqual([1, 0, 1]);
  });

  test("one with no reply doesn't count", async () => {
    codex.write(ID, [head(ID, 0), ...turnStart(0, TURN), item(0, "message", { role: "user", content: [] }), event(0, "task_complete")]);
    const { completeFrom, readable, days } = await codex.count();
    expect({ completeFrom, readable, days }).toEqual({ completeFrom: DAY, readable: true, days: {} });
  });

  test("a run of codex exec, its subagents and Codex's own helpers add their tokens and nothing else", async () => {
    codex.write(ID, oneReply(ID, 0, [100, 60, 10], { source: "exec", originator: "codex_exec" }));
    const kid = uuid(1, 1);
    codex.write(kid, [subagentHead(kid, 1, ID, ID, { originator: "codex_exec" }), ...oneReply(kid, 1).slice(1)]);
    const helpers: Record<string, unknown>[] = [
      { source: { subagent: { other: "guardian" } }, thread_source: "guardian_review" },
      { source: { subagent: "review" }, thread_source: undefined },
      { source: { internal: "memory_consolidation" }, thread_source: "memory_consolidation" },
      { source: "cli", thread_source: "thread_title" },
    ];
    helpers.forEach((how, n) => codex.write(uuid(2, n), oneReply(uuid(2, n), 2, [100, 60, 10], { session_id: ID, ...how })));
    expect((await codex.count()).days[DAY]).toMatchObject({ started: 0, active: 0, subagents: 0, tokens: { "gpt-6-sol": { written: 60, newRead: 240, reRead: 360 } } });
  });

  test("a subagent's reply, however deep, makes its session active", async () => {
    const [kid, grandkid] = [uuid(1, 1), uuid(A_DAY, 1)];
    codex.write(ID, oneReply(ID, 0));
    codex.write(kid, [subagentHead(kid, 1, ID, ID), ...oneReply(kid, 1).slice(1)]);
    codex.write(grandkid, [subagentHead(grandkid, A_DAY, kid, ID, { session_id: undefined }), ...oneReply(grandkid, A_DAY).slice(1)]);
    const { days } = await codex.count();
    expect(days[DAY]).toMatchObject({ started: 1, active: 1, subagents: 1 });
    expect(days[NEXT_DAY]).toMatchObject({ started: 0, active: 1, subagents: 1 });
  });

  test("a reverted session's two files are one session", async () => {
    codex.write(ID, oneReply(ID, 0));
    const [first, ...rest] = oneReply(ID, 5);
    codex.write(ID, [{ ...first!, payload: { ...first!.payload, history_base: { thread_id: ID, end_ordinal_exclusive: 3 } } }, ...rest], { name: `rollout-${DAY}T12-05-00-${ID}_${uuid(5, 1)}` });
    expect((await codex.count()).days[DAY]).toMatchObject({ started: 1, active: 1, tokens: { "gpt-6-sol": { written: 20, newRead: 80, reRead: 120 } } });
  });
});

describe("history of another thread", () => {
  const [fork, parentTurn, forkTurn] = [uuid(10, 1), uuid(0, 3), uuid(10, 2)];
  const own = [...turnStart(10, forkTurn), said(10), tokenCount(10, [300, 60, 15], [200, 0, 5])];
  const parents = [...turnStart(10, parentTurn), said(10), tokenCount(10, [100, 60, 10], [100, 60, 10])];
  const ownOnly = { "gpt-6-sol": { written: 5, newRead: 200, reRead: 0 } };

  test("an older fork's copy of its parent's lines isn't counted again", async () => {
    codex.write(fork, [head(fork, 10, { forked_from_id: ID, cli_version: "0.130.0" }), ...parents, tokenCount(10, [100, 60, 10], [100, 60, 10]), ...own]);
    expect((await codex.count()).days[DAY]).toMatchObject({ started: 1, tokens: ownOnly });
  });

  test("a subagent given its parent's history counts from its own first turn", async () => {
    codex.write(ID, oneReply(ID, 0));
    codex.write(fork, [subagentHead(fork, 10, ID, ID), head(ID, 0), ...parents, ...own]);
    const { days } = await codex.count();
    expect(days[DAY]).toMatchObject({ started: 1, subagents: 1, tokens: { "gpt-6-sol": { written: 15, newRead: 240, reRead: 60 } } });
  });

  test("a fork that copied nothing doesn't count its parent's total as a reply", async () => {
    codex.write(fork, [head(fork, 10, { forked_from_id: ID, history_base: { thread_id: ID }, cli_version: "0.147.0" }), ...turnStart(10, forkTurn), tokenCount(10, [100, 60, 10], [100, 60, 10]), said(10), tokenCount(10, [300, 60, 15], [200, 0, 5])]);
    expect((await codex.count()).days[DAY]!.tokens).toEqual(ownOnly);
  });

  test("a fork with no turn of its own to be found counts nothing", async () => {
    codex.write(fork, [head(fork, 10, { forked_from_id: ID }), ...parents, ...turnStart(10, "7"), said(10), tokenCount(10, [300, 60, 15], [200, 0, 5])]);
    expect((await codex.count()).days).toEqual({});
  });

  test("another agent's session brought into Codex counts only what Codex added", async () => {
    const imported = [event(0, "task_started", { turn_id: "external-import-turn-1" }), said(0), event(0, "token_count", { info: { total_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, total_tokens: 900 }, last_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, total_tokens: 900 } } }), event(0, "task_complete")];
    codex.write(uuid(0, 8), [head(uuid(0, 8), 0), ...imported]);
    const first = await codex.count();
    expect({ readable: first.readable, days: first.days }).toEqual({ readable: true, days: {} });
    codex.write(uuid(0, 8), [head(uuid(0, 8), 0), ...imported, ...turnStart(10, forkTurn), said(10), record(10, uuid(0, 8), forkTurn, "r1", [100, 60, 10])]);
    expect((await codex.count(first)).days[DAY]).toMatchObject({ started: 1, tokens: { "gpt-6-sol": ONE } });
  });
});

describe("files that can't be read", () => {
  test("a last line still being written is left for the next time", async () => {
    const file = codex.write(ID, oneReply(ID, 0), { tail: '{"timestamp":"2026-12-1' });
    const first = await codex.count();
    expect(first).toMatchObject({ readable: true, log: [] });
    expect(first.days[DAY]!.tokens).toEqual({ "gpt-6-sol": ONE });
    fs.writeFileSync(file, "");
    expect((await codex.count(first)).days).toEqual(first.days);
  });

  const UNKNOWN: [string, Line[]][] = [
    ["a first line that isn't a session's", [line(A_DAY, "header", {})]],
    ["usage that isn't numbers", [head(ID, A_DAY), ...turnStart(A_DAY, TURN), record(A_DAY, ID, TURN, "r1", [0, 0, 0], { usage: { input: "3" } })]],
    ["replies with no usage said at all", [head(ID, A_DAY), ...turnStart(A_DAY, TURN), said(A_DAY), event(A_DAY, "task_complete")]],
  ];

  test.each(UNKNOWN)("the newest file with %s stops the count at that day, until the file is gone", async (_, lines) => {
    codex.write(uuid(0, 5), oneReply(uuid(0, 5), 0));
    codex.write(uuid(A_DAY), oneReply(uuid(A_DAY), A_DAY), { day: NEXT_DAY });
    const file = codex.write(ID, lines, { day: NEXT_DAY });
    const first = await codex.count();
    expect(first).toMatchObject({ readable: false, completeFrom: DAY });
    expect(first.log).toHaveLength(1);
    expect(Object.keys(first.days)).toEqual([DAY]);
    const again = await codex.count(first);
    expect(again.readable).toBe(false);
    fs.rmSync(file);
    const after = await codex.count(again);
    expect(after.readable).toBe(true);
    expect(Object.keys(after.days)).toEqual([DAY, NEXT_DAY]);
  });

  test.each(UNKNOWN)("%s in a file older than one that can be read leaves the count complete from the day after it", async (_, lines) => {
    codex.write(uuid(0, 5), oneReply(uuid(0, 5), 0));
    codex.write(ID, lines, { day: NEXT_DAY });
    codex.write(uuid(3 * A_DAY), oneReply(uuid(3 * A_DAY), 3 * A_DAY), { day: "2026-12-13" });
    expect(await codex.count()).toMatchObject({ readable: true, completeFrom: "2026-12-12", days: { "2026-12-13": { started: 1 } } });
  });

  test("it says which days it couldn't read: those of each file it can't, and those it leaves out of the count for them", async () => {
    const odd = [line(0, "header", {})];
    codex.write(uuid(0, 5), oneReply(uuid(0, 5), 0));
    codex.write(uuid(0, 6), odd, { day: "2026-10-01" });
    // From the 11th to the 14th, and one that was read, and is damaged since.
    const long = codex.write(ID, odd, { day: NEXT_DAY });
    const later = new Date("2026-12-14T12:00:00");
    fs.utimesSync(long, later, later);
    const damaged = codex.write(uuid(6 * A_DAY), oneReply(uuid(6 * A_DAY), 6 * A_DAY), { day: "2026-12-16" });
    const first = await codex.count();
    // Older than one it can read: it is readable, and complete only after them. What it did read before that isn't counted either.
    expect(first).toMatchObject({ readable: true, completeFrom: "2026-12-15" });
    expect(first.unread!.sort((a, b) => (a.from < b.from ? -1 : 1))).toEqual([
      { from: "2026-10-01", to: "2026-10-01" },
      { from: DAY, to: DAY },
      { from: NEXT_DAY, to: "2026-12-14" },
    ]);
    fs.appendFileSync(damaged, "broken\n");
    const { readable, unread, days } = await codex.count(first);
    expect([readable, Object.keys(days)]).toEqual([false, [DAY]]);
    expect(unread!.sort((a, b) => (a.from < b.from ? -1 : 1))).toEqual([
      { from: "2026-10-01", to: "2026-10-01" },
      { from: NEXT_DAY, to: "2026-12-14" },
      { from: "2026-12-16", to: "2026-12-16" },
    ]);
  });

  test("an old file in an unknown shape that was written to lately is as new as its last line", async () => {
    codex.write(uuid(0, 5), oneReply(uuid(0, 5), 0));
    const file = codex.write(ID, [line(0, "header", {})]);
    codex.write(uuid(3 * A_DAY), oneReply(uuid(3 * A_DAY), 3 * A_DAY), { day: "2026-12-13" });
    const later = new Date("2026-12-14T12:00:00");
    fs.utimesSync(file, later, later);
    const { readable, days } = await codex.count();
    expect([readable, Object.keys(days)]).toEqual([false, []]);
  });

  test("unknown kinds of line are passed over", async () => {
    codex.write(ID, [...oneReply(ID, 0), line(1, "something_new", { usage: "?" }), event(1, "another_new"), { timestamp: at(1), type: "odd", payload: null as never }]);
    expect(await codex.count()).toMatchObject({ readable: true, days: { [DAY]: { tokens: { "gpt-6-sol": ONE } } } });
  });

  test("a damaged file is left out, and keeps what it came to before", async () => {
    codex.write(uuid(0, 5), oneReply(uuid(0, 5), 0));
    const broken = codex.write(ID, oneReply(ID, 0));
    const first = await codex.count();
    fs.writeFileSync(broken, fs.readFileSync(broken, "utf8").replace('"token_usage_record"', '"token_us\n'));
    const second = await codex.count(first);
    expect(second.days).toEqual(first.days);
    expect(second.log).toHaveLength(1);
    expect((await codex.count()).days[DAY]).toMatchObject({ started: 1, tokens: { "gpt-6-sol": ONE } });
  });

  test("a compressed file that was cut off is damaged, not short", async () => {
    const filler = Array.from({ length: 3000 }, (_, n) => line(1, "filler", { n, id: uuid(n, n * 7919) }));
    const file = codex.write(ID, [...oneReply(ID, 0), ...filler], { compressed: true });
    const whole = fs.readFileSync(file);
    fs.writeFileSync(file, whole.subarray(0, Math.floor(whole.length * 0.7)));
    const { days, log } = await codex.count();
    expect(days).toEqual({});
    expect(log).toHaveLength(1);
  });

  test("on a Node with no zstd, compressed files make Codex unreadable until there is one", async () => {
    codex.write(uuid(0, 5), oneReply(uuid(0, 5), 0));
    codex.write(ID, oneReply(ID, A_DAY), { compressed: true, day: NEXT_DAY });
    const without = await codex.count(undefined, { unzip: null });
    expect(without).toMatchObject({ readable: false, completeFrom: DAY });
    expect(Object.keys(without.days)).toEqual([DAY]);
    const { readable, days } = await codex.count(without, { unzip: () => zlib.createZstdDecompress() });
    expect(readable).toBe(true);
    expect(Object.keys(days)).toEqual([DAY, NEXT_DAY]);
  });

  test("what it logs names no file, folder, repo or session", async () => {
    codex.write(ID, [line(0, "header", { secret: "acme" })]);
    codex.write(uuid(0, 5), oneReply(uuid(0, 5), 0), { tail: "broken\n" });
    const { log } = await codex.count();
    expect(log).toHaveLength(2);
    for (const l of log) expect(l).not.toMatch(new RegExp(`acme|rollout|${ID}|${path.basename(codex.root)}`));
  });
});

test("counting changes no file of Codex's", async () => {
  const files = [codex.write(ID, oneReply(ID, 0)), codex.write(uuid(0, 5), oneReply(uuid(0, 5), 0), { compressed: true })];
  const before = files.map((f) => [fs.readFileSync(f).toString("hex"), fs.statSync(f).mtimeMs]);
  await codex.count();
  expect(files.map((f) => [fs.readFileSync(f).toString("hex"), fs.statSync(f).mtimeMs])).toEqual(before);
  expect(fs.readdirSync(codex.codexHome)).toEqual(["sessions"]);
});
