import fs from "node:fs";
import path from "node:path";
import { PROTOCOL_VERSION, type EmployeeBuilderAnswerMessage, type EmployeeBuilderSessionStartedMessage } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { createBuilderSessions } from "./builder-session.js";
import { employeeBuilderFolderOf, employeeBuilderFolderPath } from "./employee-builder-folder.js";
import type { BuilderSessionStart } from "./session.js";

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
    machine: "ada-laptop",
    account: { id: ADA.id },
    ask: async () => listed,
    driver: { startBuilder: (_server, start, answer) => (started.push(start), answer({ session: "claude-code:11111111-1111-4111-8111-111111111111" })), builderSessionsOf: () => [] },
    model: async () => "sonnet",
    prompt: async ({ key, instruction }) => `Build ${key}. ${instruction}`,
    send: (_server, m) => (sent.push(m), true),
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
  const sessions = createBuilderSessions({
    claudeDir: path.join(tempRoot(), ".claude"),
    machine: "ada-laptop",
    account: { id: ADA.id },
    ask: async () => listed,
    driver: { startBuilder: () => {}, builderSessionsOf: (server) => held[server as keyof typeof held] ?? [] },
    model: async () => "sonnet",
    prompt: async () => "",
    send: (server, m) => (sent.push([server, m]), true),
    log: () => {},
  });

  sessions.linked(SERVER);
  sessions.linked("wss://other.example");
  expect(sent).toEqual(held[SERVER].map(({ employee, session }) => [SERVER, { type: "employee-builder-session-started", v: PROTOCOL_VERSION, id: expect.any(String), employee, session }]));
  expect(new Set(sent.map(([, m]) => m.id)).size).toBe(2);
});
