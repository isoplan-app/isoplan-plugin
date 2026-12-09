// Trial runs (flowchart-trial-run.ts) through builder-employee-runs.ts on the fake claude: what only
// shows does nothing outside, each list's first few, what waits at a review step, and the folder.

import fs from "node:fs";
import path from "node:path";
import { FlowchartJobSchema, newFlowchartJob, newFlowchartStep, PROTOCOL_VERSION, withTheWaysOutOfItsKind, type EmployeeReviewWaitingMessage, type EmployeeRunRecordMessage, type EmployeeTrialRunMessage, type FlowchartJob, type FlowchartStep, type FlowchartStepInput, type FlowchartStepKind } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { createRunGit } from "../handoff/git.js";
import { createBuilderEmployeeRuns } from "./builder-employee-runs.js";
import { FAKE_EMPLOYEE_CLAUDE, until, type EmployeeRule } from "./employee-fixture.js";
import { createEmployeeTools } from "./employee-tools.js";
import type { EmployeeSettings } from "./employee.js";

vi.setConfig({ testTimeout: 120000 });

const KEY = "brightwater-outreach";
const EMPLOYEE = "3f6b1c2d-8a4e-4b7f-9c1d-2e3f4a5b6c7d";
const SERVER = "https://office.brightwater.example";
const ACCOUNT = "acct-adam";
const TRIAL = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const RULES: EmployeeRule[] = [
  { kind: "trunk", text: "Reply with only the word: ready", reply: "ready", context: 20000, initTools: ["mcp__crm__log"], initServers: ["crm"] },
  { kind: "fork", text: "Tally the people", calls: [{ tool: "give_outputs", arguments: { outputs: { Count: "3" } } }], reply: "done" },
  { kind: "fork", text: "Find the people", calls: [{ tool: "give_outputs", arguments: { outputs: { People: ["Ana", "Ben", "Cy"] } } }], reply: "done" },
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

/** Finds three people, running a command to, tallies them in the CRM, looks each one up, and asks its owner about the list. The CRM's log tool sends: it isn't marked as one that only reads. */
const JOB: FlowchartJob = FlowchartJobSchema.parse({
  ...newFlowchartJob("Brightwater outreach"),
  schedule: { every: "day", at: "09:00", timeZone: "UTC" },
  variables: [
    { id: "people", name: "People", type: "list" },
    { id: "person", name: "Person", type: "text" },
    { id: "count", name: "Count", type: "text" },
  ],
  steps: [
    s("start", "start", { next: "find" }),
    s("ai", "find", { next: "tally" }, { title: "Find the people", brief: "Find the people.", tools: ["Read", "mcp__crm__log"], runsCommandsAndWritesFiles: true, outputs: ["people"] }),
    s("ai", "tally", { next: "each" }, { title: "Tally the people", brief: "Tally the people in the CRM.", tools: ["mcp__crm__log"], outputs: ["count"] }),
    s("for-each", "each", { each: "look", done: "check" }, { title: "Each person", list: "people", each: "person" }),
    s("tool", "look", { next: "each" }, { title: "Look them up", tool: "WebFetch", inputs: [{ name: "url", from: { variable: "person" } }, { name: "prompt", from: { fixed: "Who is this?" } }], outputs: [] }),
    s("review", "check", {}, { title: "Check the people", shows: ["people"], as: "question" }),
  ],
});

const trialRun = (more: Partial<EmployeeTrialRunMessage> = {}): EmployeeTrialRunMessage => ({
  type: "employee-trial-run",
  v: PROTOCOL_VERSION,
  id: TRIAL,
  employee: EMPLOYEE,
  key: KEY,
  by: { id: ACCOUNT, name: "Adam" },
  job: JOB,
  stepsInTrialRun: { find: "only-show", tally: "only-show", look: "only-show" },
  firstOfEachList: 2,
  ...more,
});

/** The runner's builder-made side for an employee never saved on this computer: no job file. */
async function setUp() {
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const employeesDir = path.join(claudeDir, "isoplan", "employees");
  const bin = path.join(root, "claude.js");
  fs.mkdirSync(employeesDir, { recursive: true });
  fs.writeFileSync(bin, FAKE_EMPLOYEE_CLAUDE);
  fs.writeFileSync(path.join(root, "rules.json"), JSON.stringify(RULES));
  fs.writeFileSync(path.join(root, "claude.jsonl"), "");
  fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({ mcpServers: { crm: { type: "http", url: "http://127.0.0.1:1/mcp" } } }));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, FAKE_RULES: path.join(root, "rules.json"), FAKE_LOG: path.join(root, "claude.jsonl"), FAKE_PROJECTS: path.join(claudeDir, "projects") };
  const settings = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as EmployeeSettings;
  const sent: RunnerEmployeeBuilderMessage[] = [];
  const tools = createEmployeeTools({ log: () => {} });
  await tools.start();
  const runs = createBuilderEmployeeRuns({
    employees: { all: () => [], get: () => null, dir: (key) => path.join(employeesDir, key), onChange: () => {}, onRemoving: () => {}, whyNotThisKey: async () => null },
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
    connectedTools: () => [{ name: "mcp__crm__log" }],
    // The office has nothing kept of what a step learned.
    send: (_server, m) => (sent.push(m), m.type === "employee-storage-request" && setImmediate(() => runs.storage.answered(SERVER, { type: "employee-storage-answer", v: PROTOCOL_VERSION, id: m.id, revision: 0 })), true),
    scan: async () => null,
    check: async () => ({ ok: true }),
    env,
    log: () => {},
    minuteMs: 2000,
    tickMs: null,
  });
  await runs.start();
  closing.push(async () => {
    runs.close();
    await tools.stop();
  });
  const claudeLog = () =>
    fs
      .readFileSync(path.join(root, "claude.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { kind: string; argv?: string[]; text?: string });
  const pieces = () => sent.filter((m): m is EmployeeRunRecordMessage => m.type === "employee-run-record");
  const waits = () => sent.filter((m): m is EmployeeReviewWaitingMessage => m.type === "employee-review-waiting");
  const trialDir = path.join(employeesDir, KEY, "trial-runs", TRIAL);
  return { runs, claudeLog, pieces, waits, trialDir, employeesDir };
}

test("a trial run of a never-saved employee does nothing outside: its tool step that only shows makes no call and shows what it would have used its tool with, its AI steps run no commands and no tool that sends and are told so, one whose every tool is held back included, each list goes through its first few, and its review step waits, sent marked trial; once over and its record received, its folder goes", async () => {
  const t = await setUp();
  expect(await t.runs.trialRun(SERVER, trialRun())).toEqual({ type: "employee-run-started", v: PROTOCOL_VERSION, id: TRIAL, employee: EMPLOYEE, run: TRIAL });
  expect(fs.existsSync(path.join(t.trialDir, "trial.json"))).toBe(true);
  expect(fs.existsSync(path.join(t.employeesDir, `${KEY}.json`))).toBe(false);

  await until(() => t.waits().length === 1, 60000, "its review step waits");
  expect(t.waits()[0]).toMatchObject({ employee: EMPLOYEE, run: TRIAL, trial: true, step: "check", shows: [{ variable: "people", value: ["Ana", "Ben", "Cy"] }] });
  expect(t.waits()[0]).not.toHaveProperty("save");

  // The AI steps' forks alone: allowed only what reads and give_outputs, never Bash or the CRM's log tool, and told what is held back.
  const forks = t.claudeLog().filter((l) => l.kind === "fork" && l.argv);
  expect(forks).toHaveLength(2);
  const [find, tally] = forks.map((f) => f.argv![f.argv!.indexOf("--allowedTools") + 1]!.split(","));
  expect(find).toEqual(expect.arrayContaining(["Read", "mcp__isoplan__give_outputs"]));
  for (const allowed of [find!, tally!]) expect(allowed.filter((x) => x === "Bash" || x.startsWith("mcp__crm__"))).toEqual([]);
  const told = (title: string) => t.claudeLog().find((l) => l.kind === "fork" && l.text?.includes(title))!.text!;
  expect(told("Find the people")).toContain("mcp__crm__log");
  expect(told("Find the people")).toContain("held back from it too: yes");
  expect(told("Tally the people")).toContain("mcp__crm__log");
  expect(told("Tally the people")).toContain("held back from it too: no");

  // The office has each piece as it arrives: what the answer carries on after the run's end still reaches it.
  const received = async () => {
    for (const p of t.pieces()) await t.runs.records.received(SERVER, { type: "employee-run-record-received", v: PROTOCOL_VERSION, employee: EMPLOYEE, run: TRIAL, n: p.n });
  };
  await t.runs.settled();
  await received();
  await t.runs.reviews.answered(SERVER, { type: "employee-review-answered", v: PROTOCOL_VERSION, id: t.waits()[0]!.id, employee: EMPLOYEE, wayOut: "approve", by: { id: ACCOUNT, name: "Adam" }, at: new Date().toISOString() });
  await t.runs.settled();
  const pieces = t.pieces();
  expect(pieces.every((p) => p.trial === true && p.save === undefined && p.scheduledFor === undefined)).toBe(true);
  expect(pieces[0]!.started).toMatchObject({ by: "person" });
  const lines = pieces.flatMap((p) => p.steps);
  expect(lines.find((l) => l.step === "find")).toMatchObject({ onlyShown: true, wayOut: "next" });
  expect(lines.find((l) => l.step === "tally")).toMatchObject({ onlyShown: true, wayOut: "next", gaveOut: [expect.objectContaining({ variable: "count", value: "3" })] });
  expect(lines.filter((l) => l.step === "look")).toEqual([
    expect.objectContaining({ onlyShown: true, wayOut: "next", gaveOut: [], tookIn: [{ name: "url", variable: "person", value: "Ana" }, { name: "prompt", value: "Who is this?" }] }),
    expect.objectContaining({ onlyShown: true, tookIn: [{ name: "url", variable: "person", value: "Ben" }, { name: "prompt", value: "Who is this?" }] }),
  ]);
  expect(pieces.some((p) => p.ended?.how === "ran")).toBe(true);

  // Kept until the office has every piece of its record, the answer's line cut before it goes.
  await t.runs.tick();
  expect(fs.existsSync(t.trialDir)).toBe(true);
  expect(t.pieces().flatMap((p) => p.steps)).toContainEqual(expect.objectContaining({ step: "check", wayOut: "approve" }));
  await received();
  await t.runs.tick();
  expect(fs.existsSync(path.join(t.employeesDir, KEY))).toBe(false);
});

test("a trial run is refused for anyone but its owner, for a job that can't run with this computer's tools, and while another trial run of it walks", async () => {
  const t = await setUp();
  expect(await t.runs.trialRun(SERVER, trialRun({ by: { id: "acct-sam", name: "Sam" } }))).toMatchObject({ refused: "not-yours" });
  const elsewhere = { ...JOB, steps: JOB.steps.map((x) => (x.id === "look" ? { ...x, tool: "mcp__mail__send" } : x)) } as FlowchartJob;
  expect(await t.runs.trialRun(SERVER, trialRun({ job: elsewhere }))).toMatchObject({ refused: "cannot-run", says: expect.any(String) });
  const [first, second] = await Promise.all([t.runs.trialRun(SERVER, trialRun()), t.runs.trialRun(SERVER, trialRun({ id: "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e" }))]);
  expect(first).toMatchObject({ run: TRIAL });
  expect(second).toMatchObject({ refused: "run-under-way" });
  expect(fs.existsSync(t.trialDir)).toBe(true);
});
