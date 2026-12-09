// Builder-made employees' saved jobs reaching this computer (isoplan-app#450): each office's link
// (builder-employee-link.ts) with the registry (builder-employees.ts), over this computer's record
// links (expert-stack-fixture.ts) against a stand-in office.

import fs from "node:fs";
import path from "node:path";
import { DataLayerMessageSchema, JOB_BUILT_IN_TOOLS, newFlowchartJob, newFlowchartStep, PROTOCOL_VERSION, type ConnectedTool, type CounterStep, type EmployeeReviewsStillWaitingMessage, type EmployeeJobMessage, type EmployeeRunNowMessage, type EmployeeRunRecordReceivedMessage, type EmployeeStorageRequestMessage, type FlowchartJob, type ToolStep } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { computerJobDefaultsOf, createBuilderEmployeeLink, type BuilderEmployeeLinkOptions } from "./builder-employee-link.js";
import { createBuilderEmployees } from "./builder-employees.js";
import { until } from "./employee-fixture.js";
import type { EmployeesSettings } from "./employee.js";
import { computer, directoryOf, entryOf, OTHER_SERVER, RECORD, SAM, SERVER, writeExpertFile } from "./expert-stack-fixture.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 60000 });

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closing.splice(0)) await c();
});

const BRIGHTWATER = "3f6b1c2d-8a4e-4b7f-9c1d-2e3f4a5b6c7d";
const HARBOUR = "7c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const SAVE_1 = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const SAVE_2 = "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";
// A Thursday morning in London, before its weekday run.
const NOW = Date.parse("2026-11-26T08:00:00Z");

/** A job that can run: its start joined to a counter. */
function jobNamed(name: string): FlowchartJob {
  const j = newFlowchartJob(name);
  const start = j.steps[0]!;
  return {
    ...j,
    schedule: { every: "weekday", at: "09:00", timeZone: "Europe/London" },
    variables: [{ id: "companies", name: "Companies", type: "number" }],
    steps: [{ ...start, waysOut: [{ ...start.waysOut[0]!, to: "count-companies" }] }, { ...(newFlowchartStep("counter", "count-companies") as CounterStep), title: "Count companies", counts: "companies" }],
  };
}

const jobMessage = (o: Partial<EmployeeJobMessage> = {}): EmployeeJobMessage => ({ type: "employee-job", v: PROTOCOL_VERSION, employee: BRIGHTWATER, key: "brightwater-follow-ups", save: SAVE_1, on: true, job: jobNamed("Brightwater follow-ups"), ...o });
const builderDirectory = () => ({ ...directoryOf([]), employees: true as const, employeeBuilder: true as const });

/** A stand-in for the tools connected on this computer (connected-tools-here.ts): `set` changes the list and tells its listeners. */
function connectedToolsStandIn() {
  let list: ConnectedTool[] | null = null;
  const listeners: ((tools: ConnectedTool[]) => void)[] = [];
  let refreshes = 0;
  return {
    refresh: async () => (refreshes++, list),
    current: () => list,
    settled: async () => list,
    onChange: (l: (tools: ConnectedTool[]) => void) => void listeners.push(l),
    set: (tools: ConnectedTool[]) => ((list = tools), listeners.forEach((l) => l(tools))),
    refreshes: () => refreshes,
  };
}
const BUILT_INS: ConnectedTool[] = JOB_BUILT_IN_TOOLS.map((name) => ({ name, onlyReads: true }));

async function stack(reviews?: BuilderEmployeeLinkOptions["reviews"], runs?: BuilderEmployeeLinkOptions["runs"], records?: BuilderEmployeeLinkOptions["records"]) {
  const c = await computer({ servers: [SERVER, OTHER_SERVER] });
  const tools = connectedToolsStandIn();
  closing.push(c.close);
  const employeesDir = c.file("employees");
  const settings: EmployeesSettings = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")).employees;
  const registry = () => createBuilderEmployees({ employeesDir, expertHasKey: (key) => fs.existsSync(c.file("experts", `${key}.json`)), cardMadeHasKey: () => false, connectedTools: tools.settled, scan: async (t) => (t.includes("SECRET") ? "test secret" : null), log: (t) => void c.logs.push(t), now: () => NOW });
  const employees = registry();
  await employees.start();
  const links = [SERVER, OTHER_SERVER].map((server) => {
    const link = createBuilderEmployeeLink({ server, recordLink: c.links.get(server)!, employees, defaults: async () => computerJobDefaultsOf(settings), connectedTools: tools, reviews, runs, records, send: (m) => (c.sent.get(server)!.push(m), true), log: (t) => void c.logs.push(t), checkMs: 100 });
    link.onOpen();
    closing.push(async () => link.stop());
    return link;
  });
  const answers = (server = SERVER) => c.of("employee-job-applied", server);
  const jobFile = (key: string) => path.join(employeesDir, `${key}.json`);
  /** Sends the saved job and waits for its answer. */
  const save = async (m: EmployeeJobMessage, server = SERVER) => {
    const before = answers(server).length;
    c.take(m, server);
    await until(() => answers(server).length > before, 10000, "its answer");
    return answers(server).at(-1)!;
  };
  return { c, employees, registry, settings, links, answers, jobFile, save, employeesDir, tools };
}

test("nothing of the family goes, and a saved job changes nothing, on a connection whose directory doesn't say employeeBuilder; on one that does, its defaults go, a save is written and answered with its next run, again the same, off without one, and the defaults go again when runner.json changes", async () => {
  const t = await stack();
  t.c.take({ ...directoryOf([]), employees: true });
  t.c.take(jobMessage());
  await until(() => t.c.logs.some((l) => l.includes("didn't say it takes builder-made employees")), 10000, "the job not taken");
  expect(t.c.sent.get(SERVER)!.filter((m) => m.type === "computer-job-defaults" || m.type === "employee-job-applied")).toEqual([]);
  expect(fs.existsSync(t.jobFile("brightwater-follow-ups"))).toBe(false);

  t.c.reconnect();
  t.links[0]!.onOpen();
  t.c.take(builderDirectory());
  await until(() => t.c.of("computer-job-defaults").length === 1, 10000, "its defaults");
  expect(t.c.of("computer-job-defaults")[0]).toEqual({ type: "computer-job-defaults", v: PROTOCOL_VERSION, runMinutes: 30, dayMinutes: 90, runTokens: 3000000, dayTokens: 8000000, stepTries: 2, reviewWaitsForHours: 48 });

  expect(await t.save(jobMessage())).toEqual({ type: "employee-job-applied", v: PROTOCOL_VERSION, employee: BRIGHTWATER, save: SAVE_1, on: true, nextRunAt: "2026-11-26T09:00:00.000Z" });
  expect(JSON.parse(fs.readFileSync(t.jobFile("brightwater-follow-ups"), "utf8"))).toEqual({ version: 2, server: SERVER, employee: BRIGHTWATER, save: SAVE_1, on: true, job: jobMessage().job });
  const written = fs.statSync(t.jobFile("brightwater-follow-ups")).mtimeMs;
  expect(await t.save(jobMessage())).toEqual(t.answers()[0]);
  expect(fs.statSync(t.jobFile("brightwater-follow-ups")).mtimeMs).toBe(written);
  expect(await t.save(jobMessage({ save: SAVE_2, on: false }))).toEqual({ type: "employee-job-applied", v: PROTOCOL_VERSION, employee: BRIGHTWATER, save: SAVE_2, on: false });
  expect(t.employees.get("brightwater-follow-ups")!.file).toMatchObject({ save: SAVE_2, on: false });

  t.settings.stepTries = 3;
  await until(() => t.c.of("computer-job-defaults").length === 2, 10000, "its defaults again");
  expect(t.c.of("computer-job-defaults")[1]).toMatchObject({ stepTries: 3 });
  for (const m of t.c.sent.get(SERVER)!.filter((x) => x.type === "computer-job-defaults" || x.type === "employee-job-applied")) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});

test("a key this computer holds for an expert, a card-made employee, another office's builder-made employee or a trial run of it, or this employee under another key is refused in words, as is a job it can't run; the job file stays as it was, and words matching a secret pattern are held", async () => {
  const t = await stack();
  t.c.take(builderDirectory(), SERVER);
  t.c.take(builderDirectory(), OTHER_SERVER);
  const refused = async (m: EmployeeJobMessage, server = SERVER) => {
    const answer = await t.save(m, server);
    expect(DataLayerMessageSchema.safeParse(answer).success).toBe(true);
    return answer.refused;
  };

  writeExpertFile(t.c, { name: "pairing" });
  expect(await refused(jobMessage({ key: "pairing" }))).toBe("An expert called Pairing Expert is on this computer, so an employee can't be called Pairing here.");

  fs.mkdirSync(t.employeesDir, { recursive: true });
  const cardMade = JSON.stringify({ version: 1, name: "adams-outreach" });
  fs.writeFileSync(t.jobFile("adams-outreach"), cardMade);
  expect(await refused(jobMessage({ key: "adams-outreach" }))).toBe("Another employee called Adams Outreach already runs on this computer.");
  expect(fs.readFileSync(t.jobFile("adams-outreach"), "utf8")).toBe(cardMade);

  // A trial run kept under the key is the other office's employee's until it is over.
  const trial = path.join(t.employeesDir, "kestrel-outreach", "trial-runs", "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d");
  fs.mkdirSync(trial, { recursive: true });
  fs.writeFileSync(path.join(trial, "trial.json"), JSON.stringify({ version: 1, server: OTHER_SERVER, employee: HARBOUR }));
  expect(await refused(jobMessage({ key: "kestrel-outreach" }))).toBe("Another employee called Kestrel Outreach has a trial run on this computer, from another office server.");
  expect(fs.existsSync(t.jobFile("kestrel-outreach"))).toBe(false);

  expect((await t.save(jobMessage({ employee: HARBOUR, job: jobNamed("Harbour Design outreach") }), OTHER_SERVER)).on).toBe(true);
  // Named by the key both offices hold, never by the other office's job name.
  expect(await refused(jobMessage())).toBe("Another employee called Brightwater Follow Ups already runs on this computer, from another office server.");
  expect(t.employees.get("brightwater-follow-ups")!.file.employee).toBe(HARBOUR);
  expect(await refused(jobMessage({ employee: HARBOUR, key: "harbour-design-outreach", job: jobNamed("Harbour Design outreach") }), OTHER_SERVER)).toBe("This computer runs this employee as Brightwater Follow Ups, so it can't take it as Harbour Design Outreach.");

  const kept = fs.readFileSync(t.jobFile("brightwater-follow-ups"), "utf8");
  const job = jobNamed("Harbour Design outreach");
  expect(await refused(jobMessage({ employee: HARBOUR, save: SAVE_2, job: { ...job, steps: [newFlowchartJob("Harbour Design outreach").steps[0]!, job.steps[1]!] } }), OTHER_SERVER)).toBe("The start leads nowhere: join it to the first step.");
  expect(fs.readFileSync(t.jobFile("brightwater-follow-ups"), "utf8")).toBe(kept);

  // Renamed there, the other office's job still never reaches this office's refusal.
  expect(await t.save(jobMessage({ employee: HARBOUR, save: SAVE_2, job: jobNamed("Harbour Design plans for Kestrel Labs") }), OTHER_SERVER)).toMatchObject({ on: true });
  expect(await refused(jobMessage())).toBe("Another employee called Brightwater Follow Ups already runs on this computer, from another office server.");
});

test("employees-on-this-computer removes the job file and folder of each of that office's builder-made employees it doesn't list and leaves the rest, and a restarted runner reads the job files again", async () => {
  const t = await stack();
  t.c.take(builderDirectory(), SERVER);
  t.c.take(builderDirectory(), OTHER_SERVER);
  await t.save(jobMessage());
  await t.save(jobMessage({ employee: HARBOUR, key: "harbour-design-outreach", job: jobNamed("Harbour Design outreach") }), OTHER_SERVER);
  fs.mkdirSync(path.join(t.employeesDir, "brightwater-follow-ups", "runs"), { recursive: true });

  const again = t.registry();
  await again.start();
  expect(again.all().map((e) => [e.key, e.file.server, e.file.save])).toEqual([
    ["brightwater-follow-ups", SERVER, SAVE_1],
    ["harbour-design-outreach", OTHER_SERVER, SAVE_1],
  ]);

  t.c.take({ type: "employees-on-this-computer", v: PROTOCOL_VERSION, employees: [BRIGHTWATER] });
  t.c.take({ type: "employees-on-this-computer", v: PROTOCOL_VERSION, employees: [HARBOUR] }, OTHER_SERVER);
  await new Promise((r) => setTimeout(r, 300));
  expect(t.employees.all().map((e) => e.key)).toEqual(["brightwater-follow-ups", "harbour-design-outreach"]);

  t.c.take({ type: "employees-on-this-computer", v: PROTOCOL_VERSION, employees: [] });
  await until(() => t.employees.get("brightwater-follow-ups") === null, 10000, "removed");
  expect(fs.existsSync(t.jobFile("brightwater-follow-ups"))).toBe(false);
  expect(fs.existsSync(path.join(t.employeesDir, "brightwater-follow-ups"))).toBe(false);
  expect(fs.existsSync(t.jobFile("harbour-design-outreach"))).toBe(true);
});

test("the tools connected on this computer go after the first directory that says employeeBuilder, which asks for them to be read again, and again on each change, never on a connection that doesn't say it; a saved job is checked against them", async () => {
  const t = await stack();
  t.tools.set([...BUILT_INS, { name: "mcp__crm__log_email", from: "crm" }]);
  t.c.take({ ...directoryOf([]), employees: true }, OTHER_SERVER);
  t.c.take(builderDirectory());
  await until(() => t.c.of("connected-tools").length === 1, 10000, "the list sent");
  expect(t.c.of("connected-tools")[0]).toEqual({ type: "connected-tools", v: PROTOCOL_VERSION, tools: [...BUILT_INS, { name: "mcp__crm__log_email", from: "crm" }] });
  expect(t.tools.refreshes()).toBe(1);

  t.tools.set([...BUILT_INS, { name: "mcp__crm__log_email", from: "crm" }, { name: "Skill(outreach)" }]);
  await until(() => t.c.of("connected-tools").length === 2, 10000, "the list sent again");
  expect(t.c.of("connected-tools")[1]!.tools.at(-1)).toEqual({ name: "Skill(outreach)" });
  expect(t.c.of("connected-tools", OTHER_SERVER)).toEqual([]);
  for (const m of t.c.of("connected-tools")) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);

  const job = jobNamed("Brightwater follow-ups");
  const send: ToolStep = { ...(newFlowchartStep("tool", "send-follow-up") as ToolStep), title: "Send the follow-up", tool: "mcp__claude_ai_Gmail__send_message" };
  const sends = { ...job, steps: [{ ...job.steps[0]!, waysOut: [{ ...job.steps[0]!.waysOut[0]!, to: "send-follow-up" }] }, send] };
  expect((await t.save(jobMessage({ job: sends }))).refused).toBe("\"Send the follow-up\" uses send message (Gmail), which isn't connected on the computer it runs on.");
  t.tools.set([...BUILT_INS, { name: "mcp__claude_ai_Gmail__send_message", from: "Gmail" }]);
  expect(await t.save(jobMessage({ job: sends }))).toMatchObject({ on: true });

  // Its tool dropped off since: the save it holds is still turned off, and on again, without a refusal.
  t.tools.set(BUILT_INS);
  expect(await t.save(jobMessage({ job: sends, on: false }))).toEqual({ type: "employee-job-applied", v: PROTOCOL_VERSION, employee: BRIGHTWATER, save: SAVE_1, on: false });
  expect(JSON.parse(fs.readFileSync(t.jobFile("brightwater-follow-ups"), "utf8"))).toMatchObject({ save: SAVE_1, on: false });
  expect(await t.save(jobMessage({ job: sends }))).toMatchObject({ on: true });
  expect((await t.save(jobMessage({ job: sends, save: SAVE_2 }))).refused).toBe("\"Send the follow-up\" uses send message (Gmail), which isn't connected on the computer it runs on.");
});

test("what waits at review steps goes after the first directory that says employeeBuilder, and never without it; what the office sends of it reaches the reviews, and each answer is answered over the link", async () => {
  const linked: string[] = [];
  const received: string[] = [];
  const ID = "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
  const t = await stack({
    linked: (server) => void linked.push(server),
    received: (_server, m) => void received.push(m.id),
    answered: async (_server, m) => ({ type: "employee-review-answer-applied", v: PROTOCOL_VERSION, id: m.id, employee: m.employee, tooLate: true }),
  });
  t.c.take({ ...directoryOf([]), employees: true }, OTHER_SERVER);
  t.c.take(builderDirectory());
  await until(() => linked.length === 1, 10000, "the reviews told of the link");
  expect(linked).toEqual([SERVER]);
  const stillWaiting: EmployeeReviewsStillWaitingMessage = { type: "employee-reviews-still-waiting", v: PROTOCOL_VERSION, ids: [ID] };
  expect(t.links[1]!.sendNow(stillWaiting)).toBe(false);
  expect(t.links[0]!.sendNow(stillWaiting)).toBe(true);

  t.c.take({ type: "employee-review-waiting-received", v: PROTOCOL_VERSION, id: ID });
  t.c.take({ type: "employee-review-answered", v: PROTOCOL_VERSION, id: ID, employee: BRIGHTWATER, wayOut: "approve", by: { id: "acct-adam", name: "Adam" }, at: new Date(NOW).toISOString() });
  await until(() => t.c.of("employee-review-answer-applied").length === 1, 10000, "the answer applied");
  expect(t.c.of("employee-review-answer-applied")[0]).toEqual({ type: "employee-review-answer-applied", v: PROTOCOL_VERSION, id: ID, employee: BRIGHTWATER, tooLate: true });
  expect(received).toEqual([ID]);
  expect(t.c.of("employee-reviews-still-waiting", OTHER_SERVER)).toEqual([]);
});

test("Run now and a trial run from an office whose directory says employeeBuilder reach the runs, and their answers go back to that office; on a connection that doesn't say it, nothing starts", async () => {
  const asked: string[] = [];
  const RUN = "5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f";
  const t = await stack(undefined, {
    runNow: async (server, m) => (asked.push(server), { type: "employee-run-started", v: PROTOCOL_VERSION, id: m.id, employee: m.employee, run: RUN }),
    trialRun: async (server, m) => (asked.push(`${server} trial`), { type: "employee-run-started", v: PROTOCOL_VERSION, id: m.id, employee: m.employee, run: m.id }),
    trialRunsListed: async () => {},
  });
  const runNow: Omit<EmployeeRunNowMessage, "id"> = { type: "employee-run-now", v: PROTOCOL_VERSION, employee: BRIGHTWATER, by: { id: "acct-adam", name: "Adam" } };
  t.c.take({ ...directoryOf([]), employees: true }, OTHER_SERVER);
  t.c.take({ ...runNow, id: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f" }, OTHER_SERVER);
  t.c.take(builderDirectory());
  t.c.take({ ...runNow, id: "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a" });
  await until(() => t.c.of("employee-run-started").length === 1, 10000, "its answer");
  expect(t.c.of("employee-run-started")[0]).toEqual({ type: "employee-run-started", v: PROTOCOL_VERSION, id: "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a", employee: BRIGHTWATER, run: RUN });
  expect(asked).toEqual([SERVER]);
  expect(t.c.of("employee-run-started", OTHER_SERVER)).toEqual([]);

  const TRIAL = "3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b";
  t.c.take({ type: "employee-trial-run", v: PROTOCOL_VERSION, id: TRIAL, employee: BRIGHTWATER, key: "brightwater-follow-ups", by: { id: "acct-adam", name: "Adam" }, job: newFlowchartJob("Brightwater follow-ups"), stepsInTrialRun: {}, firstOfEachList: 2 });
  await until(() => t.c.of("employee-run-started").length === 2, 10000, "the trial run's answer");
  expect(t.c.of("employee-run-started")[1]).toEqual({ type: "employee-run-started", v: PROTOCOL_VERSION, id: TRIAL, employee: BRIGHTWATER, run: TRIAL });
  expect(asked).toEqual([SERVER, `${SERVER} trial`]);
});

test("a run's request to its employee's storage goes, and its answer is taken, as soon as a new connection's directory says employeeBuilder, even behind an expert's set-up still cloning from the connection before", async () => {
  const c = await computer({ checkout: null, clone: () => new Promise(() => {}) });
  closing.push(c.close);
  const answered: string[] = [];
  const link = createBuilderEmployeeLink({ server: SERVER, recordLink: c.links.get(SERVER)!, employees: { apply: async () => null, listed: async () => {} }, defaults: async () => computerJobDefaultsOf(JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")).employees), connectedTools: connectedToolsStandIn(), storage: { answered: (_server, m) => void answered.push(m.id) }, send: (m) => (c.sent.get(SERVER)!.push(m), true), log: (t) => void c.logs.push(t), checkMs: 100 });
  link.onOpen();
  closing.push(async () => link.stop());
  c.take({ ...builderDirectory(), experts: [entryOf()] });
  c.take({ type: "set-up-expert-instance", v: PROTOCOL_VERSION, request: "r-1", key: "adr", expertRecordId: RECORD, by: SAM });
  await until(() => c.cloned.length === 1, 10000, "the clone started");

  c.reconnect();
  link.onOpen();
  const request: EmployeeStorageRequestMessage = { type: "employee-storage-request", v: PROTOCOL_VERSION, id: "6e7f8a9b-0c1d-4e2f-8a3b-4c5d6e7f8a9b", employee: BRIGHTWATER, run: "5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f", op: "get", key: "last-contacted" };
  expect(link.sendNow(request)).toBe(false);
  c.take(builderDirectory());
  expect(link.sendNow(request)).toBe(true);
  c.take({ type: "employee-storage-answer", v: PROTOCOL_VERSION, id: request.id, found: true, value: 4 });
  expect(answered).toEqual([request.id]);
});

test("the record of runs goes again after the first directory that says employeeBuilder, and what that office has of it reaches the record; on a connection that doesn't say it, nothing does", async () => {
  const linked: string[] = [];
  const received: string[] = [];
  const RUN = "5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f";
  const t = await stack(undefined, undefined, { linked: (server) => void linked.push(server), received: async (server, m) => void received.push(`${server} ${m.run} ${m.n}`) });
  const has: Omit<EmployeeRunRecordReceivedMessage, "n"> = { type: "employee-run-record-received", v: PROTOCOL_VERSION, employee: BRIGHTWATER, run: RUN };
  t.c.take({ ...directoryOf([]), employees: true }, OTHER_SERVER);
  t.c.take({ ...has, n: 0 }, OTHER_SERVER);
  t.c.take(builderDirectory());
  t.c.take({ ...has, n: 1 });
  await until(() => received.length === 1, 10000, "the record told");
  expect(linked).toEqual([SERVER]);
  expect(received).toEqual([`${SERVER} ${RUN} 1`]);
});
