import { newFlowchartJob, PROTOCOL_VERSION, type EmployeeBuilderAnswerMessage, type EmployeeBuilderRequestMessage } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { BUILDER_TOOLS, createBuilderTools } from "./builder-tools.js";

const SERVER = "https://office.fernwood.example";
const EMPLOYEE = "5f0c1b9e-3a51-4c8e-9a43-0d1e2f3a4b5c";
const STEP = "0b6f1c2e-4d3a-4f5b-9c8d-7e6f5a4b3c2d";
const SECRET = "sk-ant-api03-made-up-for-this-test";

/** The tools, with an office that answers each ask with `answer` (none: it never answers); what was sent, and the log. */
function tools(answer?: (m: EmployeeBuilderRequestMessage) => Omit<EmployeeBuilderAnswerMessage, "type" | "v" | "id">, linked = true) {
  const sent: EmployeeBuilderRequestMessage[] = [];
  const logged: string[] = [];
  const t = createBuilderTools({
    send: (server, m: RunnerEmployeeBuilderMessage) => {
      if (!linked || m.type !== "employee-builder-request") return false;
      sent.push(m);
      if (answer) setImmediate(() => t.answered(server, { type: "employee-builder-answer", v: PROTOCOL_VERSION, id: m.id, ...answer(m) }));
      return true;
    },
    scan: async (text) => (text.includes("sk-ant-") ? "anthropic-api-key" : null),
    check: async ({ text }) => (text.includes("sk-ant-") ? { matched: "secret", pattern: "anthropic-api-key" } : text.includes("@") ? { matched: "personal-data", pattern: "email-address" } : { ok: true }),
    waitSeconds: async () => 0.2,
    log: (text) => void logged.push(text),
  });
  return { t, sent, logged };
}

test("there is one tool for each ask but say-stage, which is no longer offered, each named as its ask with _ for -", () => {
  expect(BUILDER_TOOLS.map((d) => d.name)).toEqual(["list_employees", "make_employee", "list_job_templates", "start_from_job_template", "read_job", "change_job", "check_job", "list_tools", "save", "set_on", "start_trial_run", "run_now", "read_run_record"]);
});

test("an ask from the builder's session names its session and its employee, and the office's answer comes back in words, with what is missing as the check says it", async () => {
  const { t, sent } = tools(() => ({ answer: { tool: "read-job", rev: 3, job: newFlowchartJob("Fernwood Outreach"), on: false, problems: [{ says: 'Join "Start" to a step.', step: "start", field: "waysOut.next" }] } }));
  const told = await t.call({ server: SERVER, session: "builder-1", employee: EMPLOYEE }, "read_job", {});
  expect(sent).toEqual([expect.objectContaining({ session: "builder-1", employee: EMPLOYEE, ask: { tool: "read-job" } })]);
  expect(told.isError).toBeUndefined();
  expect(told.text).toContain("at rev 3");
  expect(told.text).toContain('- Join "Start" to a step. (step start, field waysOut.next)');
});

test("a refusal comes back as an error in the office's words, a stale rev with the current one", async () => {
  const { t } = tools(() => ({ refused: { reason: "stale", says: "Your unsaved changes have changed since this change was made: read them again.", rev: 5 } }));
  const told = await t.call({ server: SERVER, session: "builder-1", employee: EMPLOYEE }, "change_job", { rev: 2, operation: { op: "remove-step", step: STEP } });
  expect(told).toEqual({ text: "Your unsaved changes have changed since this change was made: read them again.\nYour unsaved changes are at rev 5 now.", isError: true });
});

test("a secret or personal data in an operation is never sent, and the agent is told which field; in a new employee's name too", async () => {
  const { t, sent, logged } = tools(() => ({ answer: { tool: "change-job", rev: 1, changed: [], problems: [] } }));
  const where = { server: SERVER, session: "builder-1", employee: EMPLOYEE };
  const step = (brief: string) => ({ op: "add-step", step: { id: STEP, kind: "ai", title: "Write", brief, inputs: [], outputs: [], tools: [], experts: [], rules: [], examples: [] } });

  expect(await t.call(where, "change_job", { rev: 0, operation: step(`Use the key ${SECRET}.`) })).toEqual({ text: "Nothing was sent: operation.step.brief looks like it holds a secret. Write it again without that.", isError: true });
  expect(await t.call(where, "change_job", { rev: 0, operation: step("Write to ana@northgate.example first.") })).toEqual({ text: "Nothing was sent: operation.step.brief looks like it holds personal data. Write it again without that.", isError: true });
  expect(await t.call({ server: SERVER }, "make_employee", { name: `Outreach ${SECRET}`, office: "team" })).toMatchObject({ text: "Nothing was sent: name looks like it holds a secret. Write it again without that.", isError: true });
  expect(await t.call({ server: SERVER }, "make_employee", { name: "Replies to jane.doe@fernwood.example", office: "team" })).toMatchObject({ text: "Nothing was sent: name looks like it holds personal data. Write it again without that.", isError: true });
  expect(sent).toEqual([]);
  expect(logged.join("\n")).toContain("matched the personal-data pattern email-address");
});

test("an ask about an employee from a session that builds none must name it, and one that doesn't fit is told why; nothing is sent", async () => {
  const { t, sent } = tools(() => ({ answer: { tool: "check-job", problems: [] } }));
  expect(await t.call({ server: SERVER }, "check_job", {})).toMatchObject({ isError: true, text: expect.stringContaining("Name the employee") });
  expect(await t.call({ server: SERVER }, "set_on", { employee: EMPLOYEE })).toMatchObject({ isError: true, text: expect.stringContaining("on") });
  expect(sent).toEqual([]);
  expect(await t.call({ server: SERVER }, "check_job", { employee: EMPLOYEE })).toEqual({ text: "Nothing is missing: the job can run." });
});

test("with no answer in time the agent is told so, whether the office's link took the ask or not", async () => {
  expect((await tools().t.call({ server: SERVER, employee: EMPLOYEE }, "run_now", {})).text).toBe("The office didn't answer within 0.2 seconds. Read the job again before you go on.");
  expect((await tools(undefined, false).t.call({ server: SERVER, employee: EMPLOYEE }, "run_now", {})).text).toBe("The office couldn't be reached within 0.2 seconds, so nothing was sent.");
});
