import fs from "node:fs";
import path from "node:path";
import { EmployeeRunRecordMessageSchema, FlowchartJobSchema, MAX_RUN_RECORD_VALUE_LENGTH, newFlowchartJob, PROTOCOL_VERSION, type EmployeeRunRecordMessage, type RunRecordStep } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { REFUSAL_HELD } from "./builder-employees.js";
import { until } from "./employee-fixture.js";
import { createFlowchartRunRecords } from "./flowchart-run-record.js";
import { flowchartRunDir, readFlowchartRun, startFlowchartRun, type FlowchartRunStarted } from "./flowchart-run-state.js";

const KEY = "brightwater-follow-ups";
const EMPLOYEE = "3f6b1c2d-8a4e-4b7f-9c1d-2e3f4a5b6c7d";
const SAVE = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const RUN = "5d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a";
const MISSED = "6e3d2c1b-0a9f-4e8d-9c7b-6a5f4e3d2c1b";
const SERVER = "https://office.brightwater.example";
const T0 = Date.parse("2026-12-08T09:00:00Z");
const iso = (t: number) => new Date(t).toISOString();
const JOB = FlowchartJobSchema.parse(newFlowchartJob("Brightwater follow-ups"));
/** The secret check: a live key matches. */
const scan = async (text: string) => (/sk-live-\w+/.test(text) ? "api-key" : null);

function setUp(seconds = 60) {
  const employeesDir = path.join(tempRoot(), "employees");
  const sent: RunnerEmployeeBuilderMessage[] = [];
  const logs: string[] = [];
  const records = () =>
    createFlowchartRunRecords({
      employeesDir,
      keys: () => [KEY],
      employeeOf: (key) => (key === KEY ? { employee: EMPLOYEE, server: SERVER } : null),
      employeeOfRun: (runDir) => (path.basename(path.dirname(path.dirname(runDir))) === KEY ? { employee: EMPLOYEE, server: SERVER } : null),
      recordPieceSeconds: async () => seconds,
      send: (_server, m) => (sent.push(m), true),
      scan,
      log: (text) => void logs.push(text),
    });
  const pieces = () => sent.filter((m): m is EmployeeRunRecordMessage => m.type === "employee-run-record");
  const runDir = (run = RUN) => flowchartRunDir(path.join(employeesDir, KEY), run);
  const kept = (run = RUN) => fs.readdirSync(path.join(runDir(run), "record")).filter((f) => f !== "cut.json").sort();
  return { employeesDir, sent, logs, records, pieces, runDir, kept };
}

const line = (step: string, more: Partial<RunRecordStep> = {}): RunRecordStep => ({ step, startedAt: iso(T0), endedAt: iso(T0 + 1000), tookIn: [], gaveOut: [], wayOut: "next", ...more });

async function started(s: ReturnType<typeof setUp>, records: ReturnType<ReturnType<typeof setUp>["records"]>, more: Partial<FlowchartRunStarted> = {}) {
  return startFlowchartRun(s.runDir(), { run: RUN, save: SAVE, scheduledFor: T0, startedAt: T0 + 5000, job: JOB, ...more }, () => {}, records.lineAdded);
}

test("a run's record: piece 0 as it starts, with when its schedule started it; each line in exactly one piece, in order, at most 200 to a piece; the last with how it ended; each fits the protocol", async () => {
  const s = setUp();
  const records = s.records();
  const state = await started(s, records);
  await records.started(state);
  expect(s.pieces()).toEqual([{ type: "employee-run-record", v: PROTOCOL_VERSION, employee: EMPLOYEE, run: RUN, save: SAVE, n: 0, scheduledFor: iso(T0), started: { at: iso(T0 + 5000), by: "schedule" }, steps: [] }]);

  for (let i = 0; i < 250; i++) await state.addLine(line(i === 0 ? "start" : "log", { of: i === 0 ? undefined : [{ forEach: "each", n: i }] }));
  await records.ended(state, { at: iso(T0 + 60000), how: "ran" });
  await records.settled();
  const steps = s.pieces().map((p) => p.steps.length);
  expect(steps).toEqual([0, 200, 50]);
  expect(s.pieces().flatMap((p) => p.steps)).toEqual(state.lines());
  expect(s.pieces().map((p) => [p.n, p.ended])).toEqual([[0, undefined], [1, undefined], [2, { at: iso(T0 + 60000), how: "ran" }]]);
  for (const p of s.pieces()) expect(EmployeeRunRecordMessageSchema.safeParse(p).success).toBe(true);

  // Run now's run: started by a person, with no scheduled time.
  const now = setUp();
  const nowRecords = now.records();
  await nowRecords.started(await started(now, nowRecords, { by: "person" }));
  expect(now.pieces()[0]).toMatchObject({ n: 0, started: { at: iso(T0 + 5000), by: "person" } });
  expect(now.pieces()[0]).not.toHaveProperty("scheduledFor");
});

test("lines that wait are cut into a piece at most every recordPieceSeconds, not one per line", async () => {
  const s = setUp(1);
  const records = s.records();
  const state = await started(s, records);
  await records.started(state);
  await state.addLine(line("start"));
  await state.addLine(line("log"));
  await until(() => s.pieces().length === 2, 5000, "the lines cut into a piece");
  await records.settled();
  expect(s.pieces()[1]).toMatchObject({ n: 1, steps: [{ step: "start" }, { step: "log" }] });
});

test("before a piece leaves, a long value is cut to fit and marked cut, a value that matches a secret pattern is withheld, and a failure's words that match say the runner log has them", async () => {
  const s = setUp();
  const records = s.records();
  const state = await started(s, records);
  const long = "Brightwater ".repeat(1000);
  const items = Array.from({ length: 1000 }, (_, i) => `Harbour & Pine ${i}`);
  await state.addLine(
    line("write", {
      tookIn: [
        { name: "Notes", variable: "notes", value: long },
        { name: "Agencies", variable: "agencies", value: items },
        { name: "Size", variable: "size", value: 12 },
      ],
      gaveOut: [{ name: "Token", variable: "token", value: "Use sk-live-abc123 to sign in" }, { name: "Email", variable: "email" }],
      failed: "The CRM refused sk-live-abc123",
      wayOut: undefined,
    }),
  );
  await records.ended(state, { at: iso(T0 + 60000), how: "ran" });
  await records.settled();
  const [shown] = s.pieces().flatMap((p) => p.steps);
  const [notes, agencies, size] = shown!.tookIn;
  expect(notes).toMatchObject({ name: "Notes", cut: true });
  expect(JSON.stringify(notes!.value).length).toBeLessThanOrEqual(MAX_RUN_RECORD_VALUE_LENGTH);
  expect(long.startsWith(notes!.value as string)).toBe(true);
  expect(agencies).toMatchObject({ cut: true, value: items.slice(0, (agencies!.value as string[]).length) });
  expect(size).toEqual({ name: "Size", variable: "size", value: 12 });
  expect(shown!.gaveOut).toEqual([{ name: "Token", variable: "token", withheld: true }, { name: "Email", variable: "email" }]);
  expect(shown!.failed).toBe(REFUSAL_HELD);
  expect(JSON.stringify(s.sent)).not.toContain("sk-live");
  expect(JSON.stringify(fs.readdirSync(path.join(s.runDir(), "record")).map((f) => fs.readFileSync(path.join(s.runDir(), "record", f), "utf8")))).not.toContain("sk-live");
  expect(s.logs.join("\n")).toMatch(/withholds "Token": it matched the secret pattern api-key/);
  expect(s.logs.join("\n")).toMatch(/why step write failed isn't in its record, since it matched the secret pattern api-key/);
});

test("each piece is kept on this computer until the office has it, sent again on each link and after a restart; the lines a restart finds not in a piece are cut then; a run that never started goes with its piece", async () => {
  const s = setUp();
  const first = s.records();
  const state = await started(s, first);
  await first.started(state);
  await state.addLine(line("start"));
  await first.ended(state, { at: iso(T0 + 60000), how: "ran" });
  await first.alone(KEY, { run: MISSED, save: SAVE, scheduledFor: iso(T0 - 86400000), ended: { at: iso(T0 - 80000000), how: "missed", nextRunAt: iso(T0) } });
  await first.settled();
  expect(s.kept()).toEqual(["0.json", "1.json"]);
  expect(s.pieces().at(-1)).toMatchObject({ run: MISSED, n: 0, steps: [], ended: { how: "missed" } });
  expect(EmployeeRunRecordMessageSchema.safeParse(s.pieces().at(-1)).success).toBe(true);

  await first.received(SERVER, { type: "employee-run-record-received", v: PROTOCOL_VERSION, employee: EMPLOYEE, run: RUN, n: 0 });
  await first.received("https://office.elsewhere.example", { type: "employee-run-record-received", v: PROTOCOL_VERSION, employee: EMPLOYEE, run: RUN, n: 1 });
  expect(s.kept()).toEqual(["1.json"]);
  s.sent.length = 0;
  first.linked(SERVER);
  await first.settled();
  // Each run's pieces go on its own chain: in order within a run, in no set order between runs.
  expect(s.pieces().map((p) => [p.run, p.n])).toEqual(expect.arrayContaining([[RUN, 1], [MISSED, 0]]));
  expect(s.pieces()).toHaveLength(2);
  await first.received(SERVER, { type: "employee-run-record-received", v: PROTOCOL_VERSION, employee: EMPLOYEE, run: MISSED, n: 0 });
  expect(fs.existsSync(s.runDir(MISSED))).toBe(false);
  // A line the walk added as the runner stopped, before its piece was cut.
  first.stop();
  await state.addLine(line("log"));
  await state.written();

  s.sent.length = 0;
  const again = s.records();
  await again.load();
  again.linked(SERVER);
  await again.settled();
  expect(s.pieces().map((p) => p.n)).toEqual([1]);
  const read = (await readFlowchartRun(s.runDir(), () => {}, again.lineAdded))!;
  await again.ended(read, { at: iso(T0 + 120000), how: "ran" });
  await again.settled();
  expect(s.pieces().at(-1)).toMatchObject({ n: 2, steps: [{ step: "log" }] });
  expect(s.pieces().at(-1)).not.toHaveProperty("ended");
  expect(s.kept()).toEqual(["1.json", "2.json"]);
});
