import fs from "node:fs";
import path from "node:path";
import { PROTOCOL_VERSION, type EmployeeBuilderAnswerMessage, type EmployeeBuilderAsk, type EmployeeBuilderSessionStartedMessage, type EmployeeCreationSuggestionBuildEndedMessage } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { session as transcript, tempRoot } from "../data-layer/fixture.js";
import { createBuilderSessions, type BuilderSessionsOptions } from "./builder-session.js";
import { employeeBuilderFolderOf, employeeBuilderFolderPath } from "./employee-builder-folder.js";
import type { BuilderFirstTurnEnded, BuilderSessionStart } from "./session.js";

const SERVER = "wss://office.example";
const ADA = { id: "claude:ada", name: "Ada" };
const EMPLOYEE = "6f0c1b2a-3d4e-4f5a-8b6c-7d8e9f0a1b2c";
const listed: EmployeeBuilderAnswerMessage = { type: "employee-builder-answer", v: PROTOCOL_VERSION, id: "0b6f1c2e-4d3a-4f5b-9c8d-7e6f5a4b3c2d", answer: { tool: "list-employees", employees: [{ employee: EMPLOYEE, key: "fernwood-outreach", name: "Fernwood Outreach", office: { id: "team", name: "Fernwood" }, on: false }], offices: [{ id: "team", name: "Fernwood" }] } };

test("a start for this computer's person runs in the employee's builder folder, as its project, on the builder's model, with the prompt and what they typed; anyone else's, or an employee the office doesn't list for them, is refused in words", async () => {
  const claudeDir = path.join(tempRoot(), ".claude");
  const started: BuilderSessionStart[] = [];
  const sent: EmployeeBuilderSessionStartedMessage[] = [];
  const sessions = createBuilderSessions({
    claudeDir,
    file: path.join(claudeDir, "builds.json"),
    machine: "ada-laptop",
    account: { id: ADA.id },
    ask: async () => listed,
    driver: { startBuilder: (_server, start, answer) => (started.push(start), answer({ session: "claude-code:11111111-1111-4111-8111-111111111111" })), builderSessionsOf: () => [] },
    model: async () => "sonnet",
    prompt: async ({ key, instruction }) => `Build ${key}. ${instruction}`,
    suggestion: () => null,
    promptFromSuggestion: async () => "",
    send: (_server, m) => (sent.push(m as EmployeeBuilderSessionStartedMessage), true),
    log: () => {},
  });
  const start = (id: string, extra: object = {}) => sessions.start(SERVER, { type: "employee-builder-session-start", v: PROTOCOL_VERSION, id, employee: EMPLOYEE, by: ADA, instruction: "Write to new leads.", ...extra });

  await start("s1");
  const folder = employeeBuilderFolderPath(claudeDir, EMPLOYEE);
  expect(started).toEqual([{ id: "s1", employee: EMPLOYEE, owner: ADA.id, folder, project: `local:ada-laptop/employee-builder/${EMPLOYEE}`, model: "sonnet", instruction: "Build fernwood-outreach. Write to new leads." }]);
  expect(fs.statSync(folder).isDirectory()).toBe(true);
  expect(await employeeBuilderFolderOf(claudeDir, folder)).toEqual({ server: SERVER, employee: EMPLOYEE, key: "fernwood-outreach" });
  expect(sent[0]).toMatchObject({ id: "s1", employee: EMPLOYEE, session: "claude-code:11111111-1111-4111-8111-111111111111" });

  await start("s2", { by: { id: "claude:ben", name: "Ben" } });
  await start("s3", { employee: "7a1d2c3b-4e5f-4a6b-9c7d-8e9f0a1b2c3d" });
  expect(started).toHaveLength(1);
  expect(sent.slice(1).map((m) => [m.id, typeof m.refused])).toEqual([
    ["s2", "string"],
    ["s3", "string"],
  ]);
});

test("once an office's connection is linked again, each of its builder's sessions the driver holds is said again as started, with an id of its own, so an office that restarted knows it with no process of it running", () => {
  const sent: [string, EmployeeBuilderSessionStartedMessage][] = [];
  const held = { [SERVER]: [{ employee: EMPLOYEE, session: "claude-code:22222222-2222-4222-8222-222222222222" }, { employee: EMPLOYEE, session: "claude-code:33333333-3333-4333-8333-333333333333" }] };
  const claudeDir = path.join(tempRoot(), ".claude");
  const sessions = createBuilderSessions({
    claudeDir,
    file: path.join(claudeDir, "builds.json"),
    machine: "ada-laptop",
    account: { id: ADA.id },
    ask: async () => listed,
    driver: { startBuilder: () => {}, builderSessionsOf: (server) => held[server as keyof typeof held] ?? [] },
    model: async () => "sonnet",
    prompt: async () => "",
    suggestion: () => null,
    promptFromSuggestion: async () => "",
    send: (server, m) => (sent.push([server, m as EmployeeBuilderSessionStartedMessage]), true),
    log: () => {},
  });

  sessions.linked(SERVER);
  sessions.linked("wss://other.example");
  expect(sent).toEqual(held[SERVER].map(({ employee, session }) => [SERVER, { type: "employee-builder-session-started", v: PROTOCOL_VERSION, id: expect.any(String), employee, session }]));
  expect(new Set(sent.map(([, m]) => m.id)).size).toBe(2);
});

// A start from employee creation suggestion `sg1`, which saw two sessions on this computer.
const SUGGESTION = "sg1";
const NEWER = "aaaaaaaa-1111-4111-8111-111111111111";
const OLDER = "bbbbbbbb-2222-4222-8222-222222222222";

function fromSuggestion(o: { latest?: boolean; linkUp?: () => boolean; home?: string } = {}) {
  const home = o.home ?? tempRoot();
  const claudeDir = path.join(home, ".claude");
  const started: BuilderSessionStart[] = [];
  const firstTurns: ((ended: BuilderFirstTurnEnded) => void)[] = [];
  const refused: string[] = [];
  const ended: EmployeeCreationSuggestionBuildEndedMessage[] = [];
  const asked: [EmployeeBuilderAsk, string | undefined][] = [];
  const readJob = (latest: boolean): EmployeeBuilderAnswerMessage => ({
    type: "employee-builder-answer",
    v: PROTOCOL_VERSION,
    id: "1b6f1c2e-4d3a-4f5b-9c8d-7e6f5a4b3c2d",
    answer: { tool: "read-job", rev: 3, job: {} as never, on: false, problems: [], ...(latest && { latest: { save: "3c6f1c2e-4d3a-4f5b-9c8d-7e6f5a4b3c2d", by: ADA, at: "2026-12-09T09:00:00.000Z" } }) },
  });
  const options: BuilderSessionsOptions = {
    claudeDir,
    file: path.join(home, "builds.json"),
    machine: "ada-laptop",
    account: { id: ADA.id },
    ask: async (_server, ask, employee) => (asked.push([ask, employee]), ask.tool === "read-job" ? readJob(o.latest ?? false) : listed),
    driver: { startBuilder: (_server, start, answer, firstTurn) => (started.push(start), firstTurns.push(firstTurn!), answer({ session: "claude-code:11111111-1111-4111-8111-111111111111" })), builderSessionsOf: () => [] },
    model: async () => "sonnet",
    prompt: async () => "the ordinary prompt",
    suggestion: (id) => (id === SUGGESTION ? { startedWith: "skill:weekly-report", skill: "weekly-report", rhythm: { kind: "days", days: 4 }, sessions: [NEWER, OLDER] } : null),
    promptFromSuggestion: async ({ key, file, saw }) => `Build ${key} from ${file}: they ${saw}.`,
    send: (_server, m) => {
      if (m.type === "employee-builder-session-started") {
        if (m.refused !== undefined) refused.push(m.refused);
        return true;
      }
      if (!(o.linkUp?.() ?? true)) return false;
      ended.push(m);
      return true;
    },
    log: () => {},
  };
  const sessions = createBuilderSessions(options);
  const start = (suggestion = SUGGESTION) => sessions.start(SERVER, { type: "employee-builder-session-start", v: PROTOCOL_VERSION, id: "s1", employee: EMPLOYEE, by: ADA, employeeCreationSuggestion: suggestion });
  return { home, claudeDir, sessions, start, started, firstTurns, refused, ended, asked };
}

test("a start from an employee creation suggestion writes what it saw into its folder, each session's prompts and final replies, newest first, and starts with the suggestion's prompt; a suggestion this computer no longer keeps is refused in words (isoplan-app#458)", async () => {
  const t = fromSuggestion();
  transcript(t.home, NEWER, [
    { type: "user", message: { content: "<command-message>weekly-report</command-message>\n<command-name>/weekly-report</command-name>\n<command-args>for Fernwood</command-args>" } },
    { type: "user", isMeta: true, message: { content: "The skill's own text." } },
    { type: "assistant", message: { content: [{ type: "text", text: "Reading the numbers." }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "the raw numbers" }] } },
    { type: "assistant", message: { content: [{ type: "text", text: "Sent the report: 42 leads." }] } },
    { type: "user", message: { content: "Add the trend too." } },
    { type: "assistant", message: { content: [{ type: "text", text: "Added: up 5%." }] } },
  ]);
  transcript(t.home, OLDER, [
    { type: "user", message: { content: "Write the weekly report for Fernwood." } },
    { type: "assistant", message: { content: [{ type: "text", text: "Sent the report: 37 leads." }] } },
  ]);

  await t.start();
  const folder = employeeBuilderFolderPath(t.claudeDir, EMPLOYEE);
  const saw = fs.readFileSync(path.join(folder, "what-the-suggestion-saw.md"), "utf8");
  const order = ["/weekly-report for Fernwood", "Sent the report: 42 leads.", "Add the trend too.", "Added: up 5%.", "Write the weekly report for Fernwood.", "Sent the report: 37 leads."].map((s) => saw.indexOf(s));
  expect(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]!))).toBe(true);
  expect(saw).toContain("with the skill weekly-report on 4 of the last 7 days");
  for (const left of ["Reading the numbers.", "The skill's own text.", "the raw numbers"]) expect(saw).not.toContain(left);
  expect(t.started).toEqual([expect.objectContaining({ id: "s1", folder, instruction: "Build fernwood-outreach from what-the-suggestion-saw.md: they started it with the skill weekly-report on 4 of the last 7 days." })]);

  const gone = fromSuggestion();
  await gone.start("sg-gone");
  expect(gone.started).toEqual([]);
  expect(gone.refused).toEqual([expect.stringContaining("no longer keeps what the suggestion saw")]);
});

// The builds kept in `home`'s file, as written whole.
const kept = (home: string): { ended?: object }[] => {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, "builds.json"), "utf8")).builds;
  } catch {
    return [];
  }
};

const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
};

test("how a build from a suggestion ended goes to the office once: saved when the job has a save, left with unsaved changes when its turn ended done without one or its person stopped it, else failed with why; one the link didn't take goes once it is linked again (isoplan-app#458)", async () => {
  const saved = fromSuggestion({ latest: true });
  await saved.start();
  saved.firstTurns[0]!({ outcome: "done" });
  await until(() => saved.ended.length > 0);
  expect(saved.ended).toEqual([{ type: "employee-creation-suggestion-build-ended", v: PROTOCOL_VERSION, id: "s1", employee: EMPLOYEE, how: "saved" }]);
  expect(saved.asked.at(-1)).toEqual([{ tool: "read-job" }, EMPLOYEE]);

  const unsaved = fromSuggestion();
  await unsaved.start();
  unsaved.firstTurns[0]!({ outcome: "done" });
  await until(() => unsaved.ended.length > 0);
  expect(unsaved.ended.map((m) => m.how)).toEqual(["left-unsaved-changes"]);

  const stopped = fromSuggestion();
  await stopped.start();
  stopped.firstTurns[0]!({ outcome: "stopped" });
  await until(() => stopped.ended.length > 0);
  expect(stopped.ended.map((m) => m.how)).toEqual(["left-unsaved-changes"]);

  let up = false;
  const failed = fromSuggestion({ linkUp: () => up });
  await failed.start();
  failed.firstTurns[0]!({ outcome: "failed", why: "Claude Code stopped with an error (error_max_turns)." });
  await new Promise((r) => setTimeout(r, 50));
  expect(failed.ended).toEqual([]);
  up = true;
  failed.sessions.linked(SERVER);
  failed.sessions.linked(SERVER);
  expect(failed.ended).toEqual([{ type: "employee-creation-suggestion-build-ended", v: PROTOCOL_VERSION, id: "s1", employee: EMPLOYEE, how: "failed", why: "Claude Code stopped with an error (error_max_turns)." }]);
});

test("a build from a suggestion whose runner closed during its first turn is said after the next start, once the office is linked: failed as stopped, or saved when the job has a save; one whose ending the link didn't take goes then too (isoplan-app#458)", async () => {
  const closed = fromSuggestion();
  await closed.start();
  await until(() => kept(closed.home).length > 0);
  const next = fromSuggestion({ home: closed.home });
  await next.sessions.load();
  next.sessions.linked(SERVER);
  await until(() => next.ended.length > 0);
  expect(next.ended).toEqual([{ type: "employee-creation-suggestion-build-ended", v: PROTOCOL_VERSION, id: "s1", employee: EMPLOYEE, how: "failed", why: expect.stringContaining("stopped before the agent finished") }]);
  next.sessions.linked(SERVER);
  await new Promise((r) => setTimeout(r, 50));
  expect(next.ended).toHaveLength(1);

  const savedFirst = fromSuggestion();
  await savedFirst.start();
  await until(() => kept(savedFirst.home).length > 0);
  const savedNext = fromSuggestion({ home: savedFirst.home, latest: true });
  await savedNext.sessions.load();
  savedNext.sessions.linked(SERVER);
  await until(() => savedNext.ended.length > 0);
  expect(savedNext.ended.map((m) => m.how)).toEqual(["saved"]);

  const unsent = fromSuggestion({ linkUp: () => false });
  await unsent.start();
  unsent.firstTurns[0]!({ outcome: "failed", why: "Claude Code stopped with an error (error_max_turns)." });
  await until(() => kept(unsent.home).some((b) => b.ended));
  const unsentNext = fromSuggestion({ home: unsent.home });
  await unsentNext.sessions.load();
  unsentNext.sessions.linked(SERVER);
  expect(unsentNext.ended).toEqual([{ type: "employee-creation-suggestion-build-ended", v: PROTOCOL_VERSION, id: "s1", employee: EMPLOYEE, how: "failed", why: "Claude Code stopped with an error (error_max_turns)." }]);
});
