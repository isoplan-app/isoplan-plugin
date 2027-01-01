// A builder-made employee's schedule (builder-employee-runs.ts) on the fake claude: what holds back
// or stops its next scheduled run, and Run now.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DataLayerMessageSchema, FlowchartJobSchema, newFlowchartJob, newFlowchartStep, PROTOCOL_VERSION, withTheWaysOutOfItsKind, type EmployeeReviewWaitingMessage, type EmployeeRunNowMessage, type EmployeeRunRecordMessage, type FlowchartJob, type FlowchartStep, type FlowchartStepInput, type FlowchartStepKind } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { createRunGit } from "../handoff/git.js";
import type { BuilderEmployeeFile } from "./builder-employee-file.js";
import { createBuilderEmployeeRuns } from "./builder-employee-runs.js";
import { FAKE_EMPLOYEE_CLAUDE, until, type EmployeeRule } from "./employee-fixture.js";
import { createEmployeeTools } from "./employee-tools.js";
import type { EmployeeSettings } from "./employee.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 120000 });

const KEY = "brightwater-follow-ups";
const EMPLOYEE = "3f6b1c2d-8a4e-4b7f-9c1d-2e3f4a5b6c7d";
const SERVER = "https://office.brightwater.example";
const ACCOUNT = "acct-adam";
const DAY = 24 * 3600000;
/** 09:01 on 8 December 2026 and the days after: a minute after the job is due. */
const day = (n: number) => Date.parse("2026-12-08T09:01:00Z") + (n - 1) * DAY;
const RULES: EmployeeRule[] = [
  { kind: "trunk", text: "Reply with only the word: ready", reply: "ready", context: 20000 },
  { kind: "fork", text: "Log the answer", reply: "done", delayMs: 3000 },
];

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closing.splice(0)) await c();
});

function s(kind: FlowchartStepKind, id: string, to: Record<string, string | null> = {}, fields: object = {}): FlowchartStep {
  const first = newFlowchartStep(kind, id);
  const waysOut = first.waysOut.map((w) => ({ ...w, to: to[w.id] ?? null }));
  return withTheWaysOutOfItsKind({ ...first, ...fields, waysOut } as FlowchartStepInput);
}

/** Each day at 09:00: an email waits as a draft for up to 30 days; once approved, the answer is logged. */
const JOB: FlowchartJob = FlowchartJobSchema.parse({
  ...newFlowchartJob("Brightwater follow-ups"),
  schedule: { every: "day", at: "09:00", timeZone: "UTC" },
  variables: [{ id: "email", name: "Email", type: "text" }],
  steps: [
    s("start", "start", { next: "review" }),
    s("review", "review", { approve: "log" }, { title: "Review: the email", shows: ["email"], as: "draft", waitsForHours: 720 }),
    s("ai", "log", {}, { title: "Log the answer", brief: "Log the answer.", outputs: [] }),
  ],
});

/** Each day at 09:00, a job that can run: its one step logs the answer, which takes a few seconds. */
const LOGS: FlowchartJob = FlowchartJobSchema.parse({
  ...newFlowchartJob("Brightwater follow-ups"),
  schedule: { every: "day", at: "09:00", timeZone: "UTC" },
  steps: [s("start", "start", { next: "log" }), s("ai", "log", {}, { title: "Log the answer", brief: "Log the answer.", outputs: [] })],
});

async function setUp() {
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const employeesDir = path.join(claudeDir, "isoplan", "employees");
  const bin = path.join(root, "claude.js");
  fs.mkdirSync(employeesDir, { recursive: true });
  fs.writeFileSync(bin, FAKE_EMPLOYEE_CLAUDE);
  fs.writeFileSync(path.join(root, "rules.json"), JSON.stringify(RULES));
  fs.writeFileSync(path.join(root, "claude.jsonl"), "");
  const env = { ...process.env, FAKE_RULES: path.join(root, "rules.json"), FAKE_LOG: path.join(root, "claude.jsonl"), FAKE_PROJECTS: path.join(claudeDir, "projects") };
  const settings = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as EmployeeSettings;
  const clock = { t: Date.parse("2026-12-08T08:00:00Z") };
  const file: BuilderEmployeeFile = { version: 2, server: SERVER, employee: EMPLOYEE, save: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", on: true, job: JOB };
  const sent: RunnerEmployeeBuilderMessage[] = [];
  const waits = () => sent.filter((m): m is EmployeeReviewWaitingMessage => m.type === "employee-review-waiting");
  const runFolders = () => fs.readdirSync(path.join(employeesDir, KEY, "runs"));

  /** The runner's builder-made side over this Claude folder, its trunk grounded. */
  async function runner(more: { expertsEnabled?: boolean; ask?: () => Promise<string> } = {}) {
    const tools = createEmployeeTools({ log: () => {} });
    await tools.start();
    const runs = createBuilderEmployeeRuns({
      employees: { all: () => [{ key: KEY, file }], get: (key) => (key === KEY ? { key, file } : null), dir: (key) => path.join(employeesDir, key), onChange: () => {}, onRemoving: () => {}, whyNotThisKey: async () => null },
      employeesDir,
      logsDir: path.join(claudeDir, "isoplan", "logs"),
      projectsDir: path.join(claudeDir, "projects"),
      appDir: modDir,
      binary: async () => bin,
      settings: async () => settings,
      git: createRunGit(),
      gitTimeoutMs: async () => 20000,
      checkoutOf: async () => null,
      tools,
      account: ACCOUNT,
      expertSubject: () => "none",
      ask: async () => "No experts here.",
      connectedTools: () => [],
      // The office has nothing kept of what a step learned.
      send: (_server, m) => (sent.push(m), m.type === "employee-storage-request" && setImmediate(() => runs.storage.answered(SERVER, { type: "employee-storage-answer", v: PROTOCOL_VERSION, id: m.id, revision: 0 })), true),
      scan: async () => null,
      check: async () => ({ ok: true }),
      env,
      log: () => {},
      now: () => clock.t,
      minuteMs: 2000,
      tickMs: null,
      ...more,
    });
    // At start it looks at the schedule at once, as the runner does.
    await runs.start();
    await runs.tick();
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      runs.close();
      await tools.stop();
    };
    closing.push(close);
    const e = () => runs.get(KEY)!;
    await until(() => e().trunk.state().state === "ready", 60000, "its trunk grounded");
    /** Looks at the schedule at `t`, and waits for any run it started. */
    const tickAt = async (t: number) => {
      clock.t = t;
      await runs.tick();
      await runs.settled();
    };
    const answer = (m: EmployeeReviewWaitingMessage, wayOut: string) => runs.reviews.answered(SERVER, { type: "employee-review-answered", v: PROTOCOL_VERSION, id: m.id, employee: EMPLOYEE, wayOut, by: { id: ACCOUNT, name: "Adam" }, at: new Date(clock.t).toISOString() });
    return { runs, e, close, tickAt, answer };
  }
  const setRules = (rules: EmployeeRule[]) => fs.writeFileSync(path.join(root, "rules.json"), JSON.stringify(rules));
  const claude = () => fs.readFileSync(path.join(root, "claude.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind: string; text?: string; call?: string; result?: string });
  return { clock, file, waits, runFolders, runner, sent: () => sent, setRules, claude };
}

test("the start step's hold: a draft of its last run that waits holds back each next scheduled run, more than a week on too, until it is answered", async () => {
  const s = await setUp();
  const r = await s.runner();
  await r.tickAt(day(1));
  expect(r.e().runs.listing().ended).toMatchObject([{ outcome: "ran" }]);
  expect(s.waits()).toHaveLength(1);

  await r.tickAt(day(2));
  expect(r.e().runs.listing().heldBack).toEqual({ scheduledFor: "2026-12-09T09:00:00.000Z", draftsWaiting: 1 });
  // Its last run ended more than a week ago, and its draft still waits.
  await r.tickAt(day(9));
  expect(r.e().runs.listing().heldBack).toEqual({ scheduledFor: "2026-12-16T09:00:00.000Z", draftsWaiting: 1 });
  expect(s.runFolders()).toHaveLength(1);

  await r.answer(s.waits()[0]!, "skip");
  await r.tickAt(day(9));
  expect(s.runFolders()).toHaveLength(2);
  expect(r.e().runs.listing().ended[0]).toMatchObject({ outcome: "ran", scheduledFor: "2026-12-16T09:00:00.000Z" });
});

test("a restarted runner holds back the first run due while a draft of the last run waits", async () => {
  const s = await setUp();
  const first = await s.runner();
  await first.tickAt(day(1));
  expect(s.waits()).toHaveLength(1);
  await first.close();

  s.clock.t = day(2);
  const r = await s.runner();
  await r.tickAt(day(2));
  expect(r.e().runs.listing().heldBack).toEqual({ scheduledFor: "2026-12-09T09:00:00.000Z", draftsWaiting: 1 });
  expect(s.runFolders()).toHaveLength(1);
});

test("no scheduled run starts while the employee is off, nor while a path carried on after an answer walks", async () => {
  const s = await setUp();
  const r = await s.runner();
  s.file.on = false;
  await r.tickAt(day(1));
  expect(r.e().runs.listing().ended).toEqual([]);
  expect(r.e().runs.running()).toBe(false);

  s.file.on = true;
  await r.tickAt(day(1));
  expect(r.e().runs.listing().ended).toMatchObject([{ outcome: "ran" }]);

  // Approved: its path walks on through "Log the answer", which takes a few seconds.
  await r.answer(s.waits()[0]!, "approve");
  s.clock.t = day(2);
  await r.runs.tick();
  expect(r.runs.reviews.carryingOn(KEY)).toBe(true);
  expect(r.e().runs.running()).toBe(false);
  expect(s.runFolders()).toHaveLength(1);

  await r.runs.settled();
  await r.tickAt(day(2));
  expect(s.runFolders()).toHaveLength(2);
});

test("Run now starts a run at once while the employee is off, answered with its id; it is refused for anyone but its owner, for an employee this computer has no job file of, and while a run is under way", async () => {
  const s = await setUp();
  Object.assign(s.file, { on: false, job: LOGS });
  const r = await s.runner();
  const ask = (more: Partial<EmployeeRunNowMessage> = {}, server = SERVER) => r.runs.runNow(server, { type: "employee-run-now", v: PROTOCOL_VERSION, id: randomUUID(), employee: EMPLOYEE, by: { id: ACCOUNT, name: "Adam" }, ...more });
  expect(await ask({ by: { id: "acct-sam", name: "Sam" } })).toMatchObject({ refused: "not-yours" });
  expect(await ask({ employee: randomUUID() })).toMatchObject({ refused: "no-job-here" });
  expect(await ask({}, "https://office.elsewhere.example")).toMatchObject({ refused: "no-job-here" });

  // Two asks at once: one starts the run, whichever gets there first, and the other is refused.
  const answers = await Promise.all([ask(), ask()]);
  const started = answers.filter((a) => "run" in a);
  const refused = answers.filter((a) => "refused" in a);
  expect(started).toEqual([{ type: "employee-run-started", v: PROTOCOL_VERSION, id: expect.any(String), employee: EMPLOYEE, run: expect.any(String) }]);
  expect(refused).toMatchObject([{ type: "employee-run-started", employee: EMPLOYEE, refused: "run-under-way" }]);
  for (const answer of answers) expect(DataLayerMessageSchema.safeParse(answer).success).toBe(true);
  const run = (started[0] as { run: string }).run;
  await r.runs.settled();
  expect(s.runFolders()).toEqual([run]);
  expect(r.e().runs.listing().ended).toMatchObject([{ run, outcome: "ran" }]);
  expect(s.file.on).toBe(false);
});

test("Run now while the employee is off and its job's tools changed is refused until its trunk is grounded again for the job as saved, which asking starts", async () => {
  const s = await setUp();
  Object.assign(s.file, { on: false, job: LOGS });
  const r = await s.runner();
  const ask = () => r.runs.runNow(SERVER, { type: "employee-run-now", v: PROTOCOL_VERSION, id: randomUUID(), employee: EMPLOYEE, by: { id: ACCOUNT, name: "Adam" } });
  s.file.job = { ...LOGS, steps: LOGS.steps.map((x) => (x.kind === "ai" ? { ...x, tools: ["Read"] } : x)) } as FlowchartJob;
  expect(await ask()).toMatchObject({ refused: "cannot-run", says: expect.stringContaining("getting ready") });
  expect(r.e().runs.running()).toBe(false);

  await until(() => r.e().trunk.state().state === "ready", 60000, "its trunk grounded again");
  const started = await ask();
  expect(started).toMatchObject({ run: expect.any(String) });
  await r.runs.settled();
  expect(r.e().runs.listing().ended).toMatchObject([{ run: started.run, outcome: "ran" }]);
});

test("each run's record goes to its office: a scheduled run's piece 0 says its schedule started it, and its last how it ended; Run now's says a person did; a time missed is recorded, but not while the employee is off", async () => {
  const s = await setUp();
  Object.assign(s.file, { job: LOGS });
  const r = await s.runner();
  const pieces = (run?: string) => s.sent().filter((m): m is EmployeeRunRecordMessage => m.type === "employee-run-record" && (run === undefined || m.run === run));
  await r.tickAt(day(1));
  const [scheduled] = s.runFolders();
  expect(pieces(scheduled)[0]).toMatchObject({ employee: EMPLOYEE, save: s.file.save, n: 0, scheduledFor: "2026-12-08T09:00:00.000Z", started: { at: "2026-12-08T09:01:00.000Z", by: "schedule" } });
  expect(pieces(scheduled).flatMap((p) => p.steps.map((l) => `${l.step}→${l.wayOut}`))).toEqual(["start→next", "log→next"]);
  expect(pieces(scheduled).at(-1)!.ended).toEqual({ at: "2026-12-08T09:01:00.000Z", how: "ran" });

  const started = await r.runs.runNow(SERVER, { type: "employee-run-now", v: PROTOCOL_VERSION, id: randomUUID(), employee: EMPLOYEE, by: { id: ACCOUNT, name: "Adam" } });
  await r.runs.settled();
  expect(pieces(started.run)[0]).toMatchObject({ n: 0, started: { by: "person" } });
  expect(pieces(started.run)[0]).not.toHaveProperty("scheduledFor");

  s.file.on = false;
  await r.tickAt(day(2) + 13 * 3600000);
  s.file.on = true;
  await r.tickAt(day(3) + 13 * 3600000);
  const missed = pieces().filter((p) => p.ended?.how === "missed");
  expect(missed).toEqual([{ type: "employee-run-record", v: PROTOCOL_VERSION, employee: EMPLOYEE, run: expect.any(String), save: s.file.save, n: 0, scheduledFor: "2026-12-10T09:00:00.000Z", steps: [], ended: { at: "2026-12-10T22:01:00.000Z", how: "missed", nextRunAt: "2026-12-11T09:00:00.000Z" } }]);
});

test("with experts switched off on this computer, a run whose AI step names some finishes: its prompt names none, one it asks all the same is never asked, and its record line says it ran without them; its job still names them, so its trunk grounds no new generation", async () => {
  const s = await setUp();
  s.file.job = FlowchartJobSchema.parse({ ...LOGS, steps: LOGS.steps.map((x) => (x.id === "log" ? { ...x, experts: ["adams-writing", "parser"] } : x)) });
  s.setRules([RULES[0]!, { kind: "fork", text: "Log the answer", calls: [{ tool: "ask_expert", arguments: { expert: "parser", question: "Where does it start?" } }], reply: "done" }]);
  const on = await s.runner();
  await on.close();
  const groundings = () => s.claude().filter((l) => l.kind === "trunk" && l.text?.includes("Reply with only the word: ready")).length;
  const before = groundings();

  let asked = 0;
  const r = await s.runner({ expertsEnabled: false, ask: async () => (asked++, "An answer.") });
  await r.tickAt(day(1));
  expect(r.e().runs.listing().ended).toMatchObject([{ outcome: "ran" }]);
  expect(asked).toBe(0);
  expect(groundings()).toBe(before);
  const prompt = s.claude().find((l) => l.kind === "fork" && l.text?.includes("Log the answer"))!.text!;
  expect(prompt).toContain("The experts it may ask with ask_expert: none.");
  expect(s.claude().find((l) => l.call)!.result).toBe("Experts are switched off on this computer, so parser can't be asked. Carry on without it.");
  const lines = () => s.sent().filter((m): m is EmployeeRunRecordMessage => m.type === "employee-run-record").flatMap((m) => m.steps);
  await until(() => lines().some((l) => l.step === "log"), 20000, "its record line");
  expect(lines().find((l) => l.step === "log")).toMatchObject({ wayOut: "next", tookIn: [{ name: "Ran without its experts", value: "Experts are switched off on this computer, so it couldn't ask: Adams Writing Expert, Parser Expert." }] });
  for (const m of s.sent().filter((x) => x.type === "employee-run-record")) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});
