// A builder-made employee's schedule (builder-employee-runs.ts) on the fake claude: what holds back
// or stops its next scheduled run.

import fs from "node:fs";
import path from "node:path";
import { FlowchartJobSchema, newFlowchartJob, newFlowchartStep, PROTOCOL_VERSION, withTheWaysOutOfItsKind, type EmployeeReviewWaitingMessage, type FlowchartJob, type FlowchartStep, type FlowchartStepInput, type FlowchartStepKind } from "@isoplan/protocol";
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
  async function runner() {
    const tools = createEmployeeTools({ log: () => {} });
    await tools.start();
    const runs = createBuilderEmployeeRuns({
      employees: { all: () => [{ key: KEY, file }], get: (key) => (key === KEY ? { key, file } : null), dir: (key) => path.join(employeesDir, key), onChange: () => {}, onRemoving: () => {} },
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
      send: (_server, m) => (sent.push(m), true),
      scan: async () => null,
      env,
      log: () => {},
      now: () => clock.t,
      minuteMs: 2000,
      tickMs: null,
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
  return { clock, file, waits, runFolders, runner };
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
