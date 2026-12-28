import { expect, test } from "vitest";
import type { HistoryFile, TotalsFile } from "../usage/types.js";
import { buildAsk, buildRequests, type Counted } from "./build-request.js";
import example from "./contract-d-example.json" with { type: "json" };
import { outsideTheContract } from "./fake-accounts.js";
import { daysFrom, madeUpCounts, type MadeUp } from "./made-up-counts.js";
import type { Sent } from "./sent-file.js";
import type { Ticks } from "./wire.js";

const TODAY = "2026-12-26";
const NOW = new Date(2026, 11, 26, 12);
const NOTHING_SENT: Sent = { connection: "c", ticks: null, nextSeconds: 900, days: {} };
const TICKS: Ticks = { version: 7, repos: ["github.com/ana/tides"], skills: ["grilling"] };

const counted = (made: MadeUp, over: Partial<Counted> = {}): Counted => ({ today: TODAY, ...madeUpCounts(made, NOW), handovers: null, hasOffice: false, ...over });
/** `sent` after accounts accepted all of them. */
const accepted = (requests: ReturnType<typeof buildRequests>, ticks: Ticks, sent = NOTHING_SENT): Sent => ({ ...sent, ticks, days: Object.assign({ ...sent.days }, ...requests.map((r) => r.digests)) });
const EXAMPLE: MadeUp = {
  "claude-code": {
    from: "2026-11-27",
    days: {
      "2026-12-25": {
        started: 4,
        active: 5,
        subagents: 31,
        tokens: { "claude-opus-5-6": { written: 412000, newRead: 3900000, reRead: 61000000 }, other: { written: 1200, newRead: 9000, reRead: 0 } },
        repos: { "github.com/Ana/Tides": 2, "github.com/acme/secret": 1 },
        skills: { grilling: 1, Grilling: 1, "acme-payroll": 5 },
        unplaced: 1,
        conflicts: 2,
      },
    },
  },
  codex: { from: "2026-05-02", days: { "2026-12-25": { tokens: { "gpt-5.5-codex": { written: 8000, newRead: 120000, reRead: 900000 } }, repos: { "github.com/ana/tides": 1 } } } },
};

test("the contract's own example is what its counts make", () => {
  const requests = buildRequests(counted(EXAMPLE, { hasOffice: true, handovers: { v: 1, since: "2026-12-14", sent: { h1: "2026-12-25" }, taken: {} } }), TICKS, NOTHING_SENT);
  expect(requests.map((r) => r.body)).toEqual([example]);
  expect(outsideTheContract(example, TICKS)).toBeNull();
});

test("nothing outside the contract is in any request, whatever the files hold", () => {
  const PRIVATE = "PRIVATE";
  const day = "2026-12-25";
  const { totals, history } = madeUpCounts(
    {
      "claude-code": {
        from: "2026-11-27",
        days: Object.fromEntries(
          daysFrom("2026-11-20", 36).map((d) => [
            d,
            {
              tokens: { "claude-opus-5-6": { written: 1, newRead: 2, reRead: 3 }, "PRIVATE gateway/model": { written: 1, newRead: 1, reRead: 1 } },
              repos: { "github.com/ana/tides": 1, [`github.com/${PRIVATE}/repo`]: 1, [`local:C:/Users/${PRIVATE}`]: 2 },
              skills: { grilling: 1, [`${PRIVATE}-skill`]: 1 },
            },
          ]),
        ),
      },
    },
    NOW,
  );
  // Fields a later version, or a mistake, might put in the files, at every level.
  const dirty = (o: object) => Object.assign(o, { path: `C:/${PRIVATE}`, title: PRIVATE, [PRIVATE]: 1 });
  const t = totals as TotalsFile;
  dirty(t);
  dirty(t.completeFrom);
  t.unreadable = [PRIVATE as never, "claude-code"];
  dirty(t.days);
  for (const d of Object.values(t.days).filter((x) => typeof x === "object")) {
    dirty(d);
    (d.agents as Record<string, unknown>)[PRIVATE] = { started: 1 };
    dirty(d.agents["claude-code"]!);
    dirty(d.agents["claude-code"]!.tokens["claude-opus-5-6"]!);
    d.agents["claude-code"]!.started = d === t.days[day] ? (PRIVATE as never) : 1;
  }
  dirty(history.agents["claude-code"]!.days[day]!.repos);
  dirty(history as HistoryFile);
  const all: Counted = { today: TODAY, totals: t, history, handovers: { v: 1, since: "2026-11-01", sent: { [`${PRIVATE}-1`]: day }, taken: { [`${PRIVATE}-2`]: "2026-11-10" } }, hasOffice: true };
  const requests = buildRequests(all, TICKS, NOTHING_SENT).map((r) => r.body);
  expect(requests.flatMap((r) => r.days).length).toBeGreaterThan(28);
  for (const body of [buildAsk(all, NOTHING_SENT), ...requests]) expect(outsideTheContract(body, TICKS)).toBeNull();

  // And by the text alone: every key and every string is a word of the contract, a day, or a ticked name.
  const WORDS = ["v", "today", "completeFrom", "unreadable", "ticksVersion", "days", "day", "agents", "started", "active", "subagents", "tokens", "model", "written", "newRead", "reRead", "counts", "skills", "unplaced", "handoversSent", "handoversTaken", "conflicts", "repos", "claude-code", "codex", "handovers"];
  const strings = new Set<string>();
  JSON.stringify(requests, (key, value: unknown) => {
    if (!/^\d*$/.test(key)) strings.add(key);
    if (typeof value === "string") strings.add(value);
    return value;
  });
  expect([...strings].filter((s) => !WORDS.includes(s) && !/^\d{4}-\d{2}-\d{2}$/.test(s)).sort()).toEqual(["claude-opus-5-6", "github.com/ana/tides", "grilling", "other"]);
});

test("the check itself finds a name that isn't ticked, a stray field and a word where a number goes", () => {
  const wrong = (edit: (body: Record<string, any>) => void) => {
    const body = structuredClone(example) as Record<string, any>;
    edit(body);
    return outsideTheContract(body, TICKS);
  };
  expect(wrong((b) => (b.days[0].repos["github.com/acme/secret"] = 1))).toContain("acme/secret");
  expect(wrong((b) => (b.days[0].agents.codex.title = "x"))).toContain("title");
  expect(wrong((b) => (b.days[0].counts.skills = "grilling"))).toContain("counts");
});

test("only days that changed go again, and nothing at all when nothing did", () => {
  const made = (started: number): MadeUp => ({ "claude-code": { from: "2026-12-01", days: { "2026-12-24": {}, "2026-12-25": { started } } } });
  const sent = accepted(buildRequests(counted(made(1)), TICKS, NOTHING_SENT), TICKS);
  expect(buildRequests(counted(made(1)), TICKS, sent)).toEqual([]);
  expect(buildRequests(counted(made(2)), TICKS, sent).map((r) => r.body.days.map((d) => d.day))).toEqual([["2026-12-25"]]);
});

test("every day goes once, in day order, at most 31 a request, and only the last says from when they are complete and that the ticks are done", () => {
  const days = daysFrom("2026-10-01", 80);
  const requests = buildRequests(counted({ codex: { from: "2026-10-01", days: Object.fromEntries([...days].reverse().map((d) => [d, {}])) } }), TICKS, NOTHING_SENT).map((r) => r.body);
  expect(requests.flatMap((r) => r.days.map((d) => d.day))).toEqual(days);
  expect(Math.max(...requests.map((r) => r.days.length))).toBeLessThanOrEqual(31);
  expect(requests.map((r) => r.completeFrom)).toEqual([{}, {}, { codex: "2026-10-01" }]);
  expect(requests.map((r) => r.ticksVersion)).toEqual([undefined, undefined, 7]);
});

test("a request stays under the contract's 1 MiB however many names are ticked", () => {
  const repos = Array.from({ length: 2000 }, (_, i) => `github.com/ana/${"r".repeat(60)}${i}`);
  const by = Object.fromEntries(repos.map((r) => [r, 1]));
  const days = daysFrom("2026-12-01", 20);
  const requests = buildRequests(counted({ codex: { from: "2026-12-01", days: Object.fromEntries(days.map((d) => [d, { repos: by }])) } }), { version: 1, repos, skills: [] }, NOTHING_SENT);
  for (const { body } of requests) expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(1024 * 1024);
  expect(requests.flatMap((r) => r.body.days)).toHaveLength(20);
});

test("new ticks send every day again, for the new names alone, and are said to be done even with no day to send", () => {
  const all = counted(EXAMPLE);
  const sent = accepted(buildRequests(all, TICKS, NOTHING_SENT), TICKS);
  const next: Ticks = { version: 8, repos: ["github.com/acme/Secret"], skills: [] };
  const [request] = buildRequests(all, next, sent);
  expect(request!.body).toMatchObject({ ticksVersion: 8, days: [{ day: "2026-12-25", repos: { "github.com/acme/Secret": 1 }, skills: {} }] });
  const empty = counted({ codex: { from: "2026-12-01", days: {} } });
  expect(buildRequests(empty, next, NOTHING_SENT).map((r) => r.body)).toMatchObject([{ ticksVersion: 8, days: [] }]);
});

test("asking says the days are complete and the ticks done only when nothing is left to send for them", () => {
  const all = counted(EXAMPLE);
  const sent = accepted(buildRequests(all, TICKS, NOTHING_SENT), TICKS);
  expect(buildAsk(all, sent)).toMatchObject({ completeFrom: { codex: "2026-05-02" }, ticksVersion: 7, days: [] });
  for (const left of [NOTHING_SENT, { ...sent, days: {} }]) {
    expect(buildAsk(all, left)).not.toHaveProperty("ticksVersion");
    expect(buildAsk(all, left).completeFrom).toEqual({});
  }
});

test("handovers and conflicts are left out by a computer with no office, and handovers for the days before they were recorded", () => {
  const made: MadeUp = { codex: { from: "2026-12-01", days: { "2026-12-10": { conflicts: 3 }, "2026-12-12": {} } } };
  const handovers = { v: 1 as const, since: "2026-12-11", sent: { a: "2026-12-12", b: "2026-12-12" }, taken: { c: "2026-12-13" } };
  const [none] = buildRequests(counted(made, { handovers }), TICKS, NOTHING_SENT);
  expect(none!.body.completeFrom).toEqual({ codex: "2026-12-01" });
  expect(none!.body.days.map((d) => d.counts)).toEqual([{ skills: 0, unplaced: 0 }, { skills: 0, unplaced: 0 }]);
  const [office] = buildRequests(counted(made, { handovers, hasOffice: true }), TICKS, NOTHING_SENT);
  expect(office!.body.completeFrom).toEqual({ codex: "2026-12-01", handovers: "2026-12-11" });
  expect(office!.body.days.map((d) => [d.day, d.counts])).toEqual([
    ["2026-12-10", { skills: 0, unplaced: 0, conflicts: 3 }],
    ["2026-12-12", { skills: 0, unplaced: 0, handoversSent: 2, handoversTaken: 0, conflicts: 0 }],
    ["2026-12-13", { skills: 0, unplaced: 0, handoversSent: 0, handoversTaken: 1, conflicts: 0 }],
  ]);
});

test("a day before an agent's count is complete, or after today, isn't sent for it", () => {
  const made: MadeUp = { "claude-code": { from: "2026-12-10", days: { "2026-12-05": {}, "2026-12-08": {}, "2026-12-27": {} } }, codex: { from: "2026-12-07", days: { "2026-12-08": {} } } };
  expect(buildRequests(counted(made), TICKS, NOTHING_SENT).flatMap((r) => r.body.days.map((d) => [d.day, Object.keys(d.agents)]))).toEqual([["2026-12-08", ["codex"]]]);
});

test("with a day missing from history.json, repos and skills are left out rather than sent as none, and the ticks aren't said to be done", () => {
  const requests = buildRequests(counted(EXAMPLE, { history: { v: 1, agents: {} } }), TICKS, NOTHING_SENT).map((r) => r.body);
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toHaveProperty("ticksVersion");
  expect(requests[0]!.days[0]).not.toHaveProperty("repos");
  expect(requests[0]!.days[0]).not.toHaveProperty("skills");
  expect(requests[0]!.completeFrom).toHaveProperty("codex");
});

test("where an agent's reader failed, what its day would add to isn't sent as zero, and the days before are sent whole", () => {
  const made: MadeUp = {
    "claude-code": { from: "2026-12-01", days: { "2026-12-10": { skills: { grilling: 2 }, conflicts: 1 }, "2026-12-20": { skills: { grilling: 4 } } } },
    codex: { from: "2026-12-01", days: { "2026-12-12": { skills: { grilling: 1 } }, "2026-12-24": { repos: { "github.com/ana/tides": 1 } } } },
  };
  const all = counted(made, { hasOffice: true, handovers: { v: 1, since: "2026-12-01", sent: { h: "2026-12-25" }, taken: {} } });
  all.totals!.unreadable = ["claude-code"];
  const requests = buildRequests(all, TICKS, NOTHING_SENT).map((r) => r.body);
  const days = Object.fromEntries(requests.flatMap((r) => r.days).map((d) => [d.day, d]));
  for (const day of ["2026-12-10", "2026-12-12", "2026-12-20"]) expect(Object.keys(days[day]!.counts), day).toEqual(["skills", "unplaced", "handoversSent", "handoversTaken", "conflicts"]);
  expect(days["2026-12-24"]).toMatchObject({ agents: { codex: { started: 1 } }, counts: { handoversSent: 0, handoversTaken: 0 } });
  expect(days["2026-12-25"]).toEqual({ day: "2026-12-25", agents: {}, counts: { handoversSent: 1, handoversTaken: 0 } });
  for (const day of ["2026-12-24", "2026-12-25"]) expect(Object.keys(days[day]!).concat(Object.keys(days[day]!.counts)), day).not.toEqual(expect.arrayContaining([expect.stringMatching(/repos|skills|unplaced|conflicts/)]));
  // The page shows days nobody could read, so it can't say yet that a repo or a skill had no use.
  expect(requests.at(-1)!).not.toHaveProperty("ticksVersion");
});

test("where a reader says which days it couldn't read, only those lack their counts, and the ticks are done but for the page's 30 days", () => {
  const made: MadeUp = { "claude-code": { from: "2026-10-01", days: Object.fromEntries(["2026-11-20", "2026-11-26", "2026-11-27", "2026-12-26"].map((d) => [d, { skills: { grilling: 1 } }])) } };
  const all = counted(made);
  const sent = accepted(buildRequests(all, TICKS, NOTHING_SENT), TICKS);
  all.totals!.unreadable = ["codex"];
  const withUnread = (from: string, to: string, over: Partial<HistoryFile> = {}): Counted => ({ ...all, history: { ...all.history, ...over, agents: { ...all.history.agents, codex: { completeFrom: null, readable: false, unread: [{ from, to }], days: {}, state: null } } } });
  const without = (c: Counted) => buildRequests(c, TICKS, NOTHING_SENT).flatMap((r) => r.body.days).filter((d) => !d.repos && !d.skills && d.counts.skills === undefined).map((d) => d.day);
  const isDone = (c: Counted) => [buildRequests(c, TICKS, NOTHING_SENT).at(-1)!.body.ticksVersion, buildAsk(c, accepted(buildRequests(c, TICKS, sent), TICKS, sent)).ticksVersion];
  const old = withUnread("2026-11-20", "2026-11-26");
  expect(without(old)).toEqual(["2026-11-20", "2026-11-26"]);
  expect(isDone(old)).toEqual([7, 7]);
  // To the first day the page shows; and one with no work of another agent's.
  const shown = withUnread("2026-11-20", "2026-11-27");
  expect(without(shown)).toEqual(["2026-11-20", "2026-11-26", "2026-11-27"]);
  expect(isDone(shown)).toEqual([undefined, undefined]);
  expect(isDone(withUnread("2026-12-01", "2026-12-01"))).toEqual([undefined, undefined]);
  // The reader failed since: what it said before isn't all there is.
  const failed = withUnread("2026-11-20", "2026-11-20", { failed: ["codex"] });
  expect(without(failed)).toEqual(Object.keys(made["claude-code"]!.days));
});

test("a day this computer emptied is sent once as zeros for that agent, never with a completeFrom after it, and not while the agent can't be read", () => {
  const made: MadeUp = { "claude-code": { from: "2026-12-01", days: { "2026-12-20": { skills: { grilling: 2 } } } }, codex: { from: "2026-12-21", days: { "2026-12-21": {} } } };
  const all = counted(made);
  all.history.agents.codex!.emptied = ["2026-12-19", "2026-12-20"];
  const requests = buildRequests(all, TICKS, NOTHING_SENT);
  const nothing = { started: 0, active: 0, subagents: 0, tokens: [] };
  expect(requests.flatMap((r) => r.body.days)).toMatchObject([
    { day: "2026-12-19", agents: { codex: nothing }, counts: { skills: 0, unplaced: 0 }, repos: {}, skills: {} },
    { day: "2026-12-20", agents: { "claude-code": { started: 1 }, codex: nothing }, counts: { skills: 2 }, skills: { grilling: 2 } },
    { day: "2026-12-21", agents: { codex: { started: 1 } } },
  ]);
  for (const { body } of requests) expect(outsideTheContract(body, TICKS)).toBeNull();
  expect(requests.at(-1)!.body).toMatchObject({ completeFrom: { "claude-code": "2026-12-01", codex: "2026-12-21" }, ticksVersion: 7 });
  expect(buildRequests(all, TICKS, accepted(requests, TICKS))).toEqual([]);
  all.totals!.unreadable = ["codex"];
  expect(buildRequests(all, TICKS, NOTHING_SENT).flatMap((r) => r.body.days.filter((d) => d.agents.codex)).map((d) => d.day)).toEqual(["2026-12-21"]);
});

test("more models than the contract takes are added into other, losing no token", () => {
  const tokens = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`claude-made-up-${i}`, { written: i + 1, newRead: 1, reRead: 2 }]));
  const [r] = buildRequests(counted({ "claude-code": { from: "2026-12-01", days: { "2026-12-25": { tokens } } } }), TICKS, NOTHING_SENT);
  const sent = r!.body.days[0]!.agents["claude-code"]!.tokens;
  expect(sent.length).toBeLessThanOrEqual(20);
  expect(sent.reduce((n, t) => n + t.written, 0)).toBe(465);
  expect(sent.find((t) => t.model === "claude-made-up-29")?.written).toBe(30);
});

test("with nothing counted today, no day is claimed or sent", () => {
  const none = counted(EXAMPLE, { totals: null });
  expect(buildAsk(none, NOTHING_SENT)).toEqual({ v: 1, today: TODAY, completeFrom: {}, unreadable: [], days: [] });
  expect(buildRequests(none, TICKS, NOTHING_SENT)).toEqual([]);
});
