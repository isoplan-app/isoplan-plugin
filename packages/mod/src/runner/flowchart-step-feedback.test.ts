// The feedback step and what an AI step learned (flowchart-step-feedback.ts), on the fake claude
// against a stand-in office that keeps what each step learned with its revision.

import fs from "node:fs";
import path from "node:path";
import { FlowchartJobSchema, newFlowchartJob, newFlowchartStep, PROTOCOL_VERSION, withTheWaysOutOfItsKind, type EmployeeStorageAnswerMessage, type EmployeeStorageRequestMessage, type FlowchartJob, type FlowchartStep, type FlowchartStepInput, type FlowchartStepKind, type WhatAStepLearned } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { createRunGit } from "../handoff/git.js";
import { trunkJobOfBuilderEmployee } from "./builder-employee-trunk.js";
import { openLedger } from "./caps.js";
import { FAKE_EMPLOYEE_CLAUDE, until, type EmployeeRule } from "./employee-fixture.js";
import { createEmployeeStorageClient } from "./employee-storage-client.js";
import { createEmployeeTools } from "./employee-tools.js";
import { createEmployeeTrunk, type EmployeeSettings } from "./employee.js";
import { NOTHING_TIED } from "./expert-fixture.js";
import { createHealthLog } from "./expert-health.js";
import type { FlowchartValues } from "./flowchart-run-state.js";
import { flowchartStepHandlers, type StepHandler, type StepResult } from "./flowchart-step-handlers.js";
import { createWhatWasLearnedForOneExpert } from "./what-was-learned-for-one-expert.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 120000 });

const KEY = "harbour-pine-outreach";
const EMPLOYEE = "3f2e1d0c-9b8a-4c7d-8e6f-5a4b3c2d1e0f";
const SERVER = "ws://127.0.0.1:4799/data-layer";
const GROUNDS: EmployeeRule = { kind: "trunk", text: "Reply with only the word: ready", reply: "ready", context: 20000 };
const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closing.splice(0)) await c();
});

const step = (kind: FlowchartStepKind, id: string, title: string, fields: object = {}): FlowchartStep => withTheWaysOutOfItsKind({ ...newFlowchartStep(kind, id), title, ...fields } as FlowchartStepInput);
const JOB: FlowchartJob = FlowchartJobSchema.parse({
  ...newFlowchartJob("Harbour & Pine outreach"),
  variables: [
    { id: "agency", name: "Agency", type: "text" },
    { id: "email", name: "Email", type: "text" },
    { id: "correction", name: "Correction", type: "text" },
  ],
  steps: [
    step("start", "start", "Start"),
    step("ai", "write", "Write the email", { brief: "Write a short first email to the agency.", inputs: ["agency"], outputs: ["email"] }),
    step("feedback", "learn", "Learn from the correction", { correction: "correction", whatWasCorrected: ["email"], improves: ["write"] }),
  ],
});
const LEARN = "Work the correction into";
const gives = (outputs: Record<string, unknown>) => ({ tool: "give_outputs" as const, arguments: { outputs } });
const learned = (rules: string[], examples: string[] = []): WhatAStepLearned => ({ rules, examples });

/** A stand-in office keeping what each step learned with its revision; `meanwhile` runs before each set, as an edit on the floor would. */
function office(o: { meanwhile?: (kept: Map<string, { learned: WhatAStepLearned; revision: number }>) => void } = {}) {
  const kept = new Map<string, { learned: WhatAStepLearned; revision: number }>();
  const sent: EmployeeStorageRequestMessage[] = [];
  const logs: string[] = [];
  const client = createEmployeeStorageClient({
    employeesDir: tempRoot(),
    employeeOfRun: () => ({ employee: EMPLOYEE, server: SERVER }),
    storageWaitSeconds: async () => 5,
    send: (server, m) => {
      if (m.type !== "employee-storage-request") return false;
      sent.push(m);
      const had = kept.get(m.learnedBy!);
      let more: Partial<EmployeeStorageAnswerMessage> = had ? { found: true, learned: had.learned, revision: had.revision } : { revision: 0 };
      if (m.op === "set") {
        o.meanwhile?.(kept);
        const now = kept.get(m.learnedBy!)?.revision ?? 0;
        if (now !== m.ifRevision) more = { refused: "changed-meanwhile" };
        else {
          kept.set(m.learnedBy!, { learned: m.learned!, revision: now + 1 });
          more = { revision: now + 1 };
        }
      }
      setImmediate(() => client.answered(server, { type: "employee-storage-answer", v: PROTOCOL_VERSION, id: m.id, ...more }));
      return true;
    },
    scan: async () => null,
    check: async ({ text }) => (/[\w.]+@[\w.]+/.test(text) ? { matched: "personal-data", pattern: "an email address" } : { ok: true }),
    log: (text) => void logs.push(text),
  });
  return { kept, sent, logs, client };
}

// A builder-made employee's trunk on the fake claude, grounded, and its steps' handlers with `storage`.
async function grounded(rules: EmployeeRule[], storage: ReturnType<typeof office>) {
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const dir = path.join(claudeDir, "isoplan", "employees", KEY);
  const rulesFile = path.join(root, "rules.json");
  const claudeLog = path.join(root, "claude.jsonl");
  const bin = path.join(root, "claude.js");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(bin, FAKE_EMPLOYEE_CLAUDE);
  fs.writeFileSync(claudeLog, "");
  fs.writeFileSync(rulesFile, JSON.stringify([GROUNDS, ...rules]));
  const base = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as EmployeeSettings;
  const settings: EmployeeSettings = { ...base, employees: { ...base.employees, whatAStepLearnedMaxCharacters: 200 } };
  const tools = createEmployeeTools({ log: () => {} });
  await tools.start();
  const file = { version: 2 as const, server: SERVER, employee: EMPLOYEE, save: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", on: true, job: JOB };
  const whatWasLearned = createWhatWasLearnedForOneExpert({ dir, log: () => {} });
  whatWasLearned.bind(NOTHING_TIED);
  const trunk = createEmployeeTrunk({
    key: KEY,
    job: () => trunkJobOfBuilderEmployee(file, dir, settings.employees.stepModels.ai),
    dir,
    read: path.join(dir, "read"),
    health: createHealthLog(path.join(root, "health.log")),
    projectsDir: path.join(claudeDir, "projects"),
    appDir: modDir,
    binary: async () => bin,
    settings: async () => settings,
    git: createRunGit(),
    gitTimeoutMs: async () => 20000,
    checkoutOf: async () => null,
    cloneFrom: () => true,
    env: { ...process.env, FAKE_RULES: rulesFile, FAKE_LOG: claudeLog, FAKE_PROJECTS: path.join(claudeDir, "projects") },
    log: () => {},
    onChange: () => {},
    onTrunk: () => {},
    whatWasLearned,
    tools,
    experts: () => [],
    ledger: await openLedger(path.join(dir, "ledger.json")),
    minuteMs: 2000,
  });
  closing.push(async () => (trunk.close(), await tools.stop()));
  await trunk.start();
  await until(() => trunk.state().state === "ready", 60000, "the trunk grounded");
  const handlers = flowchartStepHandlers({ trunk, dir, appDir: modDir, settings: async () => settings, ask: async () => "No experts here.", now: Date.now }, undefined, storage.client);
  const run = (id: string, variables: FlowchartValues, trial = false): Promise<StepResult> => {
    const s = JOB.steps.find((x) => x.id === id)!;
    return Promise.resolve((handlers[s.kind] as StepHandler)({ key: KEY, run: "5d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a", ...(trial && { trial: true as const }), job: JOB, step: s, variables, of: [], try: 1, deadline: Date.now() + 600000, limitAt: () => null }));
  };
  const claude = () => fs.readFileSync(claudeLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind: string; argv?: string[]; turn?: number; text?: string; call?: string; result?: string });
  const forkPrompts = () => claude().filter((x) => x.kind === "fork" && x.turn === 1 && x.text !== undefined).map((x) => x.text!);
  return { run, claude, forkPrompts };
}

const CORRECTED = { agency: "Harbour & Pine", email: "Dear Sir or Madam, we build websites.", correction: "Too stiff: open with their name and keep it to three lines." };
const flag = (argv: string[], f: string) => argv[argv.indexOf(f) + 1]!;

test("a feedback step rewrites what each step it improves learned, as a whole, on the feedback model with no tool but give_outputs: one too long is given again, it is set with the revision it read, and the path carries on; in a trial run it works for real", async () => {
  const o = office();
  o.kept.set("write", { learned: learned(["Sign off as Sam."]), revision: 3 });
  const s = await grounded(
    [
      {
        kind: "fork",
        text: LEARN,
        calls: [gives({ write: learned(["Sign off as Sam.", "x".repeat(300)]) }), gives({ write: learned(["Sign off as Sam.", "Open with the agency's name.", "Keep it to three lines."], ["Hi Harbour & Pine, ..."]) })],
        reply: "done",
      },
    ],
    o,
  );
  expect(await s.run("learn", CORRECTED, true)).toEqual({ wayOut: "next", tokens: expect.any(Number) });
  expect(o.kept.get("write")).toEqual({ learned: learned(["Sign off as Sam.", "Open with the agency's name.", "Keep it to three lines."], ["Hi Harbour & Pine, ..."]), revision: 4 });
  // Read, then set with the revision read, for real though it is a trial run.
  expect(o.sent.map((m) => [m.op, m.learnedBy, m.ifRevision, m.trial])).toEqual([["get", "write", undefined, undefined], ["set", "write", 3, undefined]]);
  expect(s.claude().filter((x) => x.call).map((x) => x.result)[0]).toBe(`What "Write the email" learned is 316 characters: make it at most 200. Give all of them again with give_outputs.`);

  const prompt = s.forkPrompts()[0]!;
  expect(prompt).toContain(CORRECTED.correction);
  expect(prompt).toContain(`- Email: ${JSON.stringify(CORRECTED.email)}`);
  expect(prompt).toContain(`write: "Write the email"`);
  expect(prompt).toContain(JSON.stringify(learned(["Sign off as Sam."])));
  const fork = s.claude().filter((x) => x.argv)[1]!.argv!;
  expect(flag(fork, "--model")).toBe("sonnet");
  expect(flag(fork, "--allowedTools")).toBe("mcp__isoplan__give_outputs");

  // An empty correction teaches nothing, with no fork.
  expect(await s.run("learn", { ...CORRECTED, correction: "" })).toEqual({ wayOut: "next" });
  expect(s.forkPrompts()).toHaveLength(1);
});

test("what a step learned changed on the floor while a feedback step worked: it reads it again and works the correction in once more, then keeps both", async () => {
  let edits = 1;
  const o = office({
    meanwhile: (kept) => {
      if (edits-- > 0) kept.set("write", { learned: learned(["Never mention prices."]), revision: 1 });
    },
  });
  const s = await grounded([{ kind: "fork", text: LEARN, calls: [gives({ write: learned(["Never mention prices.", "Open with the agency's name."]) })], reply: "done" }], o);
  expect(await s.run("learn", CORRECTED)).toMatchObject({ wayOut: "next" });
  expect(o.sent.map((m) => [m.op, m.ifRevision])).toEqual([["get", undefined], ["set", 0], ["get", undefined], ["set", 1]]);
  expect(o.kept.get("write")).toEqual({ learned: learned(["Never mention prices.", "Open with the agency's name."]), revision: 2 });
  const [first, again] = s.forkPrompts();
  expect(first).toContain(JSON.stringify(learned([])));
  expect(again).toContain(JSON.stringify(learned(["Never mention prices."])));
});

test("personal data in what a step learned fails the feedback step, with nothing sent; the runner log names the pattern", async () => {
  const o = office();
  const s = await grounded([{ kind: "fork", text: LEARN, calls: [gives({ write: learned(["Copy in sam@harbourpine.example on each email."]) })], reply: "done" }], o);
  expect(await s.run("learn", CORRECTED)).toMatchObject({ failed: `What "Learn from the correction" learned has personal data, so nothing was sent: the runner log on this computer says which pattern.` });
  expect(o.sent.map((m) => m.op)).toEqual(["get"]);
  expect(o.kept.has("write")).toBe(false);
  expect(o.logs.join("\n")).toContain("personal-data pattern an email address");
});

test("an AI step's prompt carries what it learned, read from its employee's storage before its fork", async () => {
  const o = office();
  o.kept.set("write", { learned: learned(["Open with the agency's name."], ["Hi Harbour & Pine, saw your new site."]), revision: 2 });
  const s = await grounded([{ kind: "fork", text: "Write a short first email", calls: [gives({ Email: "Hi Harbour & Pine, ..." })], reply: "done" }], o);
  expect(await s.run("write", { agency: "Harbour & Pine" })).toMatchObject({ wayOut: "next", sets: { email: "Hi Harbour & Pine, ..." } });
  expect(o.sent.map((m) => [m.op, m.learnedBy])).toEqual([["get", "write"]]);
  const prompt = s.forkPrompts()[0]!;
  expect(prompt).toContain("What it learned from its owner's corrections. Rules:\n\n- Open with the agency's name.\n\nExamples:\n\n- Hi Harbour & Pine, saw your new site.");
});
