import fs from "node:fs";
import path from "node:path";
import { EmployeeCreationSuggestionJobMessageSchema, EmployeeCreationSuggestionMessageSchema, PROTOCOL_VERSION } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import type { RunnerEmployeeMessage } from "../data-layer/link.js";
import type { DataLayerLine } from "../lines.js";
import type { JobFromSessions, JobFromSessionsInput } from "./job-from-sessions-model-call.js";
import { createEmployeeCreationSuggestions, employeeDoesIt } from "./employee-creation-suggestions.js";
import { loadPatterns } from "./scan.js";
import { createCheckBeforeItLeaves } from "./what-was-learned-before-it-leaves.js";

const SERVER = "ws://127.0.0.1:4799/data-layer";
const ADAM = { id: "claude:acc-adam", name: "Adam" };
const PROJECT = { id: "github.com/acme/docs", name: "docs" };
const HOUR = 3600000;
const JOB: JobFromSessions = { key: "agency-outreach", subject: "Drafts cold emails to agencies.", job: { brief: "Find agencies that qualify and draft one email to each.", rules: ["One email per agency."], documents: [], examples: [], schedule: { every: "weekday", at: "09:00" }, tools: ["Read", "WebSearch"], experts: [] } };
const start = { session: "s1", day: "2026-11-26", at: Date.parse("2026-11-26T09:00:00Z"), startedWith: "skill:outreach", skill: "outreach", server: SERVER, project: PROJECT.id, cwd: "/work/docs" };

function setUp(written: (JobFromSessions | null)[] = [JOB], root = tempRoot(), anEmployeeHereDoesIt: (startedWith: string) => boolean = () => false) {
  const sent: RunnerEmployeeMessage[] = [];
  const lines: DataLayerLine[] = [];
  const inputs: JobFromSessionsInput[] = [];
  const clock = { t: Date.parse("2026-11-26T12:00:00Z") };
  const suggestions = createEmployeeCreationSuggestions({
    file: path.join(root, "employee-creation-suggestions.json"),
    projectsDir: path.join(root, "projects"),
    claudeDir: root,
    account: ADAM,
    settings: async () => ({ sessionsAJobIsWrittenFrom: 5, jobFromSessionsTriedAgainAfterHours: 24 }),
    officeFor: async () => ({ server: SERVER, project: PROJECT }),
    send: (_server, m) => (sent.push(m), true),
    write: async (input) => (inputs.push(input), written.length > 1 ? written.shift()! : written[0]!),
    check: createCheckBeforeItLeaves({ secretPatterns: async () => [{ name: "test secret", regex: /SECRET/ }], personalDataPatterns: () => loadPatterns(path.join(modDir, "personal-data-patterns.json"), path.join(root, "none.json"), () => {}) }),
    expertsAsked: async () => ["adams-writing"],
    anEmployeeHereDoesIt,
    hooked: () => ({ send: (l) => void lines.push(l) }),
    log: () => {},
    now: () => clock.t,
  });
  const suggested = () => sent.filter((m) => m.type === "employee-creation-suggestion");
  return { suggestions, sent, lines, inputs, clock, suggested, root };
}

test("a suggestion carries only its id, rhythm, skill and time, to one office; its job goes on its person's opening, checked again, never for another account; dismissed for good, it is never suggested again; a job with personal data or a secret makes no suggestion", async () => {
  const s = setUp();
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  expect(s.sent).toHaveLength(1);
  const suggestion = s.sent[0]!;
  expect(EmployeeCreationSuggestionMessageSchema.safeParse(suggestion).success).toBe(true);
  expect(Object.keys(suggestion).sort()).toEqual(["at", "id", "rhythm", "skill", "type", "v"]);
  expect(JSON.stringify(suggestion)).not.toContain("agencies");
  expect(s.lines[0]).toMatchObject({ type: "employee-creation-suggestion", skill: "outreach" });
  const id = (suggestion as { id: string }).id;

  await s.suggestions.jobWanted(SERVER, { type: "employee-creation-suggestion-job-wanted", v: PROTOCOL_VERSION, request: "r1", id, by: { id: "claude:acc-valentina", name: "Valentina" } });
  expect(s.sent).toHaveLength(1);
  await s.suggestions.jobWanted(SERVER, { type: "employee-creation-suggestion-job-wanted", v: PROTOCOL_VERSION, request: "r2", id, by: ADAM });
  const job = s.sent[1]!;
  expect(EmployeeCreationSuggestionJobMessageSchema.safeParse(job).success).toBe(true);
  expect(job).toMatchObject({ request: "r2", id, key: "agency-outreach", subject: JOB.subject, project: PROJECT, job: { brief: JOB.job.brief } });

  s.suggestions.ended(SERVER, { type: "employee-creation-suggestion-ended", v: PROTOCOL_VERSION, id, why: "dismissed", forever: true });
  expect(s.lines.at(-1)).toMatchObject({ type: "employee-creation-suggestion-ended", id });
  await s.suggestions.jobWanted(SERVER, { type: "employee-creation-suggestion-job-wanted", v: PROTOCOL_VERSION, request: "r3", id, by: ADAM });
  expect(s.sent.at(-1)).toMatchObject({ request: "r3", gone: true });
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 5 }, [start]);
  expect(s.suggested()).toHaveLength(1);

  const personal = setUp([{ ...JOB, job: { ...JOB.job, rules: ["Sign off as adam@studio.example."] } }]);
  await personal.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  expect(personal.sent).toEqual([]);
  const secret = setUp([{ ...JOB, job: { ...JOB.job, brief: "Use the SECRET list of agencies." } }]);
  await secret.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  expect(secret.sent).toEqual([]);
});

test("the job is written from the skill's own file and the newest sessions' first prompts and final reports, with the experts they asked", async () => {
  const s = setUp();
  fs.mkdirSync(path.join(s.root, "skills", "outreach"), { recursive: true });
  fs.writeFileSync(path.join(s.root, "skills", "outreach", "SKILL.md"), "Find agencies and draft one email each.");
  fs.mkdirSync(path.join(s.root, "projects", "work-docs"), { recursive: true });
  const transcript = [
    { type: "user", message: { content: "<command-name>/outreach</command-name>" } },
    { type: "user", message: { content: "Today: agencies in Bath." } },
    { type: "assistant", message: { content: [{ type: "text", text: "Looking." }] } },
    { type: "assistant", message: { content: [{ type: "text", text: "Drafted 3 emails." }] } },
  ];
  fs.writeFileSync(path.join(s.root, "projects", "work-docs", "s1.jsonl"), transcript.map((x) => JSON.stringify(x)).join("\n"));
  const older = Array.from({ length: 6 }, (_, n) => ({ ...start, session: `old-${n}`, at: start.at - (n + 1) * 24 * HOUR }));
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start, ...older]);
  const input = s.inputs[0]!;
  expect(input.skill).toEqual({ name: "outreach", text: "Find agencies and draft one email each." });
  expect(input.sessions).toHaveLength(5);
  expect(input.sessions[0]).toEqual({ firstPrompt: "Today: agencies in Bath.", finalReport: "Drafted 3 emails.", startedAt: "2026-11-26T09:00:00.000Z" });
  expect(input.experts).toEqual(["adams-writing"]);
});

test("no job written, or one that didn't pass its check, makes no suggestion and is tried again a day later, kept across a restart; a suggestion that expired is never made again, even once it is gone after 30 days", async () => {
  const s = setUp([null, JOB]);
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  expect(s.suggested()).toEqual([]);
  s.clock.t += 2 * HOUR;
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 5 }, [start]);
  expect(s.inputs).toHaveLength(1);
  // A day on, after a restart: written, and suggested.
  await s.suggestions.written();
  const again = setUp([JOB], s.root);
  again.clock.t = s.clock.t + 23 * HOUR;
  await again.suggestions.load();
  await again.suggestions.rhythm("skill:outreach", { kind: "days", days: 5 }, [start]);
  expect(again.suggested()).toHaveLength(1);

  const id = (again.suggested()[0] as { id: string }).id;
  again.suggestions.ended(SERVER, { type: "employee-creation-suggestion-ended", v: PROTOCOL_VERSION, id, why: "expired" });
  await again.suggestions.written();
  const later = setUp([JOB], s.root);
  later.clock.t = again.clock.t + 31 * 24 * HOUR;
  await later.suggestions.load();
  expect(later.suggestions.get(id)).toBeNull();
  await later.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  expect(later.suggested()).toEqual([]);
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

test("never suggested for what an employee here does already: a skill its run's or after approval's tools name", async () => {
  expect(employeeDoesIt({ tools: ["Read", "Skill(outreach)"] }, "skill:outreach")).toBe(true);
  expect(employeeDoesIt({ tools: ["Read"], afterApproval: { brief: "Send it from my mail.", tools: ["Skill(outreach)"] } }, "skill:outreach")).toBe(true);
  expect(employeeDoesIt({ tools: ["Read", "Skill(outreach)"] }, "skill:research")).toBe(false);
  expect(employeeDoesIt({ tools: ["Read"] }, "prompt:0f3a")).toBe(false);
  const job = { tools: ["Read", "Skill(outreach)"] };
  const s = setUp([JOB], tempRoot(), (startedWith) => employeeDoesIt(job, startedWith));
  await s.suggestions.rhythm("skill:outreach", { kind: "days", days: 4 }, [start]);
  expect(s.sent).toEqual([]);
  expect(s.inputs).toEqual([]);
});
