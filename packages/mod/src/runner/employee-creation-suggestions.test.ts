import fs from "node:fs";
import path from "node:path";
import { EmployeeCreationSuggestionJobMessageSchema, EmployeeCreationSuggestionMessageSchema, newFlowchartStep, PROTOCOL_VERSION, type FlowchartStep } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import type { RunnerEmployeeMessage } from "../data-layer/link.js";
import type { DataLayerLine } from "../lines.js";
import { createEmployeeCreationSuggestions, employeeDoesIt } from "./employee-creation-suggestions.js";

const SERVER = "ws://127.0.0.1:4799/data-layer";
const ADAM = { id: "claude:acc-adam", name: "Adam" };
const PROJECT = { id: "github.com/acme/docs", name: "docs" };
const HOUR = 3600000;
const start = { session: "s1", day: "2026-11-26", at: Date.parse("2026-11-26T09:00:00Z"), startedWith: "skill:outreach", skill: "outreach", server: SERVER, project: PROJECT.id, cwd: "/work/docs" };

function setUp(root = tempRoot(), anEmployeeHereDoesIt: (startedWith: string) => boolean = () => false) {
  const sent: RunnerEmployeeMessage[] = [];
  const lines: DataLayerLine[] = [];
  const clock = { t: Date.parse("2026-11-26T12:00:00Z") };
  const file = path.join(root, "employee-creation-suggestions.json");
  const suggestions = createEmployeeCreationSuggestions({
    file,
    settings: async () => ({ sessionsAJobIsWrittenFrom: 5 }),
    officeFor: async () => ({ server: SERVER, project: PROJECT }),
    send: (_server, m) => (sent.push(m), true),
    anEmployeeHereDoesIt,
    hooked: () => ({ send: (l) => void lines.push(l) }),
    log: () => {},
    now: () => clock.t,
  });
  const suggested = () => sent.filter((m) => m.type === "employee-creation-suggestion");
  return { suggestions, sent, lines, clock, suggested, root, file };
}

test("a suggestion carries only its id, rhythm, skill and time, to one office, and keeps only the ids of its newest sessions; no job is written, so one asked for is gone; dismissed for good, it is never suggested again", async () => {
  const s = setUp();
  const older = Array.from({ length: 6 }, (_, n) => ({ ...start, session: `old-${n}`, at: start.at - (n + 1) * 24 * HOUR }));
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start, ...older]);
  expect(s.sent).toHaveLength(1);
  const suggestion = s.sent[0]!;
  expect(EmployeeCreationSuggestionMessageSchema.safeParse(suggestion).success).toBe(true);
  expect(Object.keys(suggestion).sort()).toEqual(["at", "id", "rhythm", "skill", "type", "v"]);
  expect(s.lines[0]).toMatchObject({ type: "employee-creation-suggestion", skill: "outreach" });
  const id = (suggestion as { id: string }).id;
  await s.suggestions.written();
  const kept = JSON.parse(fs.readFileSync(s.file, "utf8"));
  expect(kept.suggestions[0].sessions).toEqual(["s1", "old-0", "old-1", "old-2", "old-3"]);
  expect(kept.suggestions[0]).not.toHaveProperty("jobFromSessions");

  s.suggestions.jobWanted(SERVER, { type: "employee-creation-suggestion-job-wanted", v: PROTOCOL_VERSION, request: "r1", id, by: ADAM });
  expect(EmployeeCreationSuggestionJobMessageSchema.safeParse(s.sent[1]).success).toBe(true);
  expect(s.sent[1]).toEqual({ type: "employee-creation-suggestion-job", v: PROTOCOL_VERSION, request: "r1", id, gone: true });

  s.suggestions.ended(SERVER, { type: "employee-creation-suggestion-ended", v: PROTOCOL_VERSION, id, why: "dismissed", forever: true });
  expect(s.lines.at(-1)).toMatchObject({ type: "employee-creation-suggestion-ended", id });
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 5 }, [start]);
  expect(s.suggested()).toHaveLength(1);
});

test("a suggestion kept by a runner that wrote a job before the click loses its job on load, and keeps the session it named", async () => {
  const root = tempRoot();
  const file = path.join(root, "employee-creation-suggestions.json");
  const old = { id: "abc", startedWith: "skill:outreach", skill: "outreach", rhythm: { kind: "days", days: 4 }, server: SERVER, project: PROJECT.id, session: "s1", at: start.at, sent: true, jobFromSessions: { key: "agency-outreach", subject: "Drafts emails.", job: { brief: "Find agencies." } } };
  fs.writeFileSync(file, JSON.stringify({ version: 1, suggestions: [old], suggestedFor: [] }));
  const s = setUp(root);
  await s.suggestions.load();
  s.suggestions.rehooked("s1");
  expect(s.lines).toEqual([expect.objectContaining({ type: "employee-creation-suggestion", id: "abc" })]);
  s.suggestions.opened(SERVER);
  await s.suggestions.written();
  const kept = JSON.parse(fs.readFileSync(file, "utf8"));
  expect(kept.suggestions[0]).not.toHaveProperty("jobFromSessions");
  expect(kept.suggestions[0].sessions).toEqual(["s1"]);
});

test("expired: suggested again on its next start by hand, also after a restart once it is gone after 30 days", async () => {
  const s = setUp();
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  const id = (s.suggested()[0] as { id: string }).id;
  s.suggestions.ended(SERVER, { type: "employee-creation-suggestion-ended", v: PROTOCOL_VERSION, id, why: "expired" });
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 5 }, [start]);
  expect(s.suggested()).toHaveLength(2);
  const again = (s.suggested()[1] as { id: string }).id;
  expect(again).not.toBe(id);
  expect(s.suggestions.get(id)).toBeNull();

  s.suggestions.ended(SERVER, { type: "employee-creation-suggestion-ended", v: PROTOCOL_VERSION, id: again, why: "expired" });
  await s.suggestions.written();
  const later = setUp(s.root);
  later.clock.t = s.clock.t + 31 * 24 * HOUR;
  await later.suggestions.load();
  expect(later.suggestions.get(again)).toBeNull();
  await later.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  expect(later.suggested()).toHaveLength(1);
});

test("dismissed for now: suggested again once its time has passed, and not before", async () => {
  const s = setUp();
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  const id = (s.suggested()[0] as { id: string }).id;
  s.suggestions.ended(SERVER, { type: "employee-creation-suggestion-ended", v: PROTOCOL_VERSION, id, why: "dismissed", until: new Date(s.clock.t + 7 * 24 * HOUR).toISOString() });
  s.clock.t += 24 * HOUR;
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 5 }, [start]);
  expect(s.suggested()).toHaveLength(1);
  s.clock.t += 7 * 24 * HOUR;
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 5 }, [start]);
  expect(s.suggested()).toHaveLength(2);
  expect((s.suggested()[1] as { id: string }).id).not.toBe(id);
});

test("never suggested for what an employee here does already: a skill its run's or after approval's tools name, or a flowchart job's tool step or AI step's tools", async () => {
  expect(employeeDoesIt({ tools: ["Read", "Skill(outreach)"] }, "skill:outreach")).toBe(true);
  expect(employeeDoesIt({ tools: ["Read"], afterApproval: { brief: "Send it from my mail.", tools: ["Skill(outreach)"] } }, "skill:outreach")).toBe(true);
  expect(employeeDoesIt({ tools: ["Read", "Skill(outreach)"] }, "skill:research")).toBe(false);
  expect(employeeDoesIt({ tools: ["Read"] }, "prompt:0f3a")).toBe(false);
  const ai = (tools: string[]): FlowchartStep => ({ ...(newFlowchartStep("ai", "draft") as Extract<FlowchartStep, { kind: "ai" }>), tools });
  const tool = (name: string): FlowchartStep => ({ ...(newFlowchartStep("tool", "send") as Extract<FlowchartStep, { kind: "tool" }>), tool: name });
  expect(employeeDoesIt({ steps: [newFlowchartStep("start", "start"), ai(["WebSearch", "Skill(Outreach)"])] }, "skill:outreach")).toBe(true);
  expect(employeeDoesIt({ steps: [newFlowchartStep("start", "start"), tool("Skill(outreach)")] }, "skill:outreach")).toBe(true);
  expect(employeeDoesIt({ steps: [newFlowchartStep("start", "start"), ai(["WebSearch"]), newFlowchartStep("tool", "send")] }, "skill:outreach")).toBe(false);
  const job = { tools: ["Read", "Skill(outreach)"] };
  const s = setUp(tempRoot(), (startedWith) => employeeDoesIt(job, startedWith));
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  expect(s.sent).toEqual([]);
});
