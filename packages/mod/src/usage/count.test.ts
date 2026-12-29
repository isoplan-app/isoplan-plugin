import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { gitRepo, line, tempRoot } from "../data-layer/fixture.js";
import { at, counter, names, reply } from "./claude/fixture.js";
import { claudeCodeReader } from "./claude/reader.js";
import { countUsage } from "./count.js";
import { historyPath, readHistory, readTotals, totalsPath } from "./files.js";
import type { AgentDay, AgentDayDetail, AgentUsage, UsageReader } from "./types.js";

const NOW = new Date("2026-12-20T12:00:00Z");
const quiet = () => {};
const MODEL = "claude-opus-5-5";

const aDay = (over: Partial<AgentDay & AgentDayDetail> = {}): AgentDay & AgentDayDetail => ({ started: 1, active: 1, subagents: 0, tokens: { [MODEL]: { written: 1, newRead: 2, reRead: 3 } }, skills: {}, repos: {}, unplaced: 0, conflicts: 0, ...over });
const known = (days: AgentUsage["days"], over: Partial<AgentUsage> = {}): AgentUsage => ({ completeFrom: "2026-12-01", readable: true, days, state: null, ...over });
const gives = (usage: AgentUsage): UsageReader => async () => usage;
const count = (folder: string, readers: Parameters<typeof countUsage>[0]["readers"], log: (l: string) => void = quiet) => countUsage({ folder, readers, names, now: () => NOW, log });

test("no repo's name, skill's name, path or read position reaches totals.json", async () => {
  const c = counter();
  const repo = gitRepo(path.join(c.home, "secret-repo"));
  fs.writeFileSync(path.join(repo, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/secret-owner/secret-repo.git\n');
  c.lead("secret-session", [
    reply("secret-reply", "2026-12-19T10:00:00Z", { model: "secret-gateway/opus", calls: [{ id: "k", name: "Skill", input: { skill: "secret-skill" } }, { id: "e", name: "Edit", input: { file_path: path.join(repo, "secret-file.ts") } }] }),
    at("2026-12-19T10:00:01Z", line.result(c.home, "k", {})),
    at("2026-12-19T10:00:01Z", line.result(c.home, "e", {})),
  ]);
  const claude = claudeCodeReader({ claudeDir: c.claudeDir, home: c.home, names, touchedTools: ["Edit"], shellTools: [], settings: [], scratch: [] });
  // A reader that hands over more than it should, in every place it can.
  const careless = {
    ...known({ "2026-12-19": { ...aDay({ skills: { "secret-skill": 2 }, repos: { "github.com/secret-owner/x": 1 }, tokens: { "secret-model": { written: 1, newRead: 1, reRead: 1, "secret-key": "secret" } as never } }), secret: "secret" } as never, "secret-day": aDay() }),
    secret: "secret",
    state: { "secret-path": 1 },
  };
  const folder = tempRoot();
  await count(folder, { "claude-code": claude, codex: gives(careless) });
  const text = fs.readFileSync(totalsPath(folder), "utf8");
  expect(fs.readFileSync(historyPath(folder), "utf8")).toContain("secret-repo");
  expect(text).not.toMatch(/secret|github|local:|jsonl/i);
  expect(text).not.toContain(path.basename(c.home));
  // Every key and text in it is one of these kinds.
  const kinds = /^(v|countedAt|completeFrom|unreadable|days|agents|claude-code|codex|started|active|subagents|tokens|other|written|newRead|reRead|skills|unplaced|conflicts|\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?)$/;
  JSON.parse(text, (key, value) => {
    if (key) expect(/^\d+$/.test(key) || kinds.test(key), key).toBe(true);
    if (typeof value === "string") expect(value).toMatch(kinds);
    else if (typeof value === "number") expect(value).toBeLessThan(200);
    return value;
  });
  expect((await readTotals(folder, quiet))!.days["2026-12-19"]).toMatchObject({ skills: 3, agents: { "claude-code": { started: 1, tokens: { other: { written: 1 } } }, codex: { tokens: { other: { written: 1 } } } } });
});

test("the totals of a day add up both agents, and hold no day from before an agent's count was complete", async () => {
  const folder = tempRoot();
  await count(folder, {
    "claude-code": gives(known({ "2026-11-30": aDay(), "2026-12-02": aDay({ skills: { a: 2, b: 1 }, unplaced: 1, conflicts: 4 }) })),
    codex: gives(known({ "2026-11-30": aDay({ skills: { a: 1 } }), "2026-12-02": aDay({ skills: { a: 1 }, unplaced: 1 }) }, { completeFrom: "2026-11-01", readable: false })),
  });
  const totals = (await readTotals(folder, quiet))!;
  expect(totals.completeFrom).toEqual({ "claude-code": "2026-12-01", codex: "2026-11-01" });
  expect(totals.unreadable).toEqual(["codex"]);
  expect(totals.days["2026-11-30"]).toMatchObject({ skills: 1 });
  expect(Object.keys(totals.days["2026-11-30"]!.agents)).toEqual(["codex"]);
  expect(totals.days["2026-12-02"]).toMatchObject({ skills: 4, unplaced: 2, conflicts: 4 });
});

test("one agent's day names at most 20 models, and loses no tokens", async () => {
  const folder = tempRoot();
  const tokens = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`claude-opus-${i % 10}-${Math.floor(i / 10)}`, { written: i, newRead: 1, reRead: 1 }]));
  await count(folder, { codex: gives(known({ "2026-12-02": aDay({ tokens }) })) });
  const kept = Object.values((await readTotals(folder, quiet))!.days["2026-12-02"]!.agents.codex!.tokens);
  expect(kept).toHaveLength(20);
  expect(kept.reduce((n, t) => n + t.written, 0)).toBe(435);
});

test("a reader that fails loses neither the other's numbers nor what it knew, and its error's text isn't logged", async () => {
  const folder = tempRoot();
  const codex = known({ "2026-12-02": aDay() });
  await count(folder, { "claude-code": gives(known({ "2026-12-02": aDay() })), codex: gives(codex) });
  const logged: string[] = [];
  const fails: UsageReader = async ({ previous }) => {
    previous!.days = {};
    throw new Error("no such file C:/secret/path");
  };
  await count(folder, { "claude-code": gives(known({ "2026-12-02": aDay({ started: 5 }) })), codex: fails }, (l) => logged.push(l));
  expect((await readHistory(folder, quiet)).agents.codex).toEqual(codex);
  const totals = (await readTotals(folder, quiet))!;
  expect(totals.days["2026-12-02"]!.agents).toMatchObject({ "claude-code": { started: 5 }, codex: { started: 1 } });
  expect(totals.unreadable).toEqual(["codex"]);
  expect(logged.join()).not.toContain("secret");
  expect((await readHistory(folder, quiet)).failed).toEqual(["codex"]);
  await count(folder, { codex: gives(codex) });
  expect(await readHistory(folder, quiet)).not.toHaveProperty("failed");
});

test("a count out of time keeps what it read and leaves the totals as they were, and the next goes on from there", async () => {
  const folder = tempRoot();
  // Four things to read, two at a time.
  const steps: UsageReader = async ({ previous, outOfTime }) => {
    let read = (previous?.state as number | undefined) ?? 0;
    while (read < 4 && !outOfTime()) read++;
    return known({ "2026-12-02": aDay({ started: read }) }, { state: read });
  };
  const codexRead: number[] = [];
  const codex: UsageReader = async () => (codexRead.push(1), known({}));
  const short = () => {
    let asked = 0;
    return countUsage({ folder, readers: { "claude-code": steps, codex }, names, now: () => NOW, log: quiet, outOfTime: () => ++asked > 2 });
  };
  expect(await short()).toBe("cut-short");
  expect(fs.readdirSync(folder)).toEqual(["history.json"]);
  expect(codexRead).toEqual([]);
  expect(await short()).toBe("counted");
  expect((await readTotals(folder, quiet))!.days["2026-12-02"]!.agents["claude-code"]!.started).toBe(4);
});

test("a day that has nothing any more is remembered as emptied until it has something again, and one from before the count was complete isn't", async () => {
  const folder = tempRoot();
  const emptied = async () => (await readHistory(folder, quiet)).agents.codex!.emptied;
  await count(folder, { codex: gives(known({ "2026-11-30": aDay(), "2026-12-02": aDay(), "2026-12-03": aDay() })) });
  expect(await emptied()).toBeUndefined();
  for (let i = 0; i < 2; i++) {
    await count(folder, { codex: gives(known({ "2026-12-03": aDay() })) });
    expect(await emptied()).toEqual(["2026-12-02"]);
  }
  await count(folder, { codex: gives(known({ "2026-12-02": aDay(), "2026-12-03": aDay() })) });
  expect(await emptied()).toBeUndefined();
  // An agent this computer no longer counts.
  await count(folder, {});
  expect(await emptied()).toEqual(["2026-12-02", "2026-12-03"]);
  expect((await readTotals(folder, quiet))!).toMatchObject({ days: {}, completeFrom: {}, unreadable: [] });
});

test("the history is written for its user only", async () => {
  const written = vi.spyOn(fsp, "writeFile");
  const folder = tempRoot();
  await count(folder, { codex: gives(known({})) });
  const modes = written.mock.calls.filter(([file]) => String(file).includes("history.json")).map(([, , options]) => (options as { mode?: number }).mode);
  written.mockRestore();
  expect(modes).toEqual([0o600]);
  if (process.platform !== "win32") expect(fs.statSync(historyPath(folder)).mode & 0o777).toBe(0o600);
});

test("two counts never run at once, in one process or two", async () => {
  const folder = tempRoot();
  let running = 0;
  let most = 0;
  const slow: UsageReader = async () => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 30));
    running--;
    return known({});
  };
  expect((await Promise.all([count(folder, { codex: slow }), count(folder, { codex: slow })])).sort()).toEqual(["already-counting", "counted"]);
  expect(most).toBe(1);
  // Another process, alive, holds the lock; then it has ended.
  fs.writeFileSync(path.join(folder, "count.lock"), JSON.stringify({ pid: process.ppid }));
  expect(await count(folder, { codex: slow })).toBe("already-counting");
  fs.writeFileSync(path.join(folder, "count.lock"), JSON.stringify({ pid: 2 ** 30 }));
  expect(await count(folder, { codex: slow })).toBe("counted");
  expect(fs.readdirSync(folder).sort()).toEqual(["history.json", "totals.json"]);
});

test.each([["cut short", '{"v":1,"agents":{"codex":'], ["not a history", '{"v":1,"agents":{"codex":{"completeFrom":"x"}}}'], ["a later version", '{"v":2}']])("a history that is %s is set aside, and the count starts again", async (_, text) => {
  const folder = tempRoot();
  fs.writeFileSync(historyPath(folder), text);
  fs.writeFileSync(totalsPath(folder), "nonsense");
  let previous: unknown = "unset";
  const logged: string[] = [];
  await count(folder, { codex: async (c) => ((previous = c.previous), known({ "2026-12-02": aDay() })) }, (l) => logged.push(l));
  expect(previous).toBeUndefined();
  expect(fs.readFileSync(path.join(folder, "history.damaged.json"), "utf8")).toBe(text);
  expect(logged).toHaveLength(1);
  expect((await readTotals(folder, quiet))!.days["2026-12-02"]).toBeDefined();
});
