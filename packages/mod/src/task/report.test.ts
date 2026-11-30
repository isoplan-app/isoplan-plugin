// Reporting a task (isoplan-app#360): sendReport against a fake office server on a fake side link,
// what the agent is told of each answer, and the note its lead is woken with.

import { PROTOCOL_VERSION, type DataLayerMessage, type OfficeServerMessage, type TaskEscalationMessage, type TaskFact, type TaskReportMessage } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { SideLink } from "../handoff/connection.js";
import { checkEscalation, checkGate, checkReport, sendEscalation, sendGate, sendReport } from "./report.js";
import { escalatedText, gatedText, leadEscalationText, leadGatedText, notReportedText, notSentText, leadReportText, reportedText } from "./text.js";

const v = PROTOCOL_VERSION;
const at = "2026-11-26T12:00:00.000Z";
const task = (more: Partial<TaskFact> = {}): TaskFact => ({ id: "t-1", spec: "Build part 1.", deps: [], lead: "claude-code:lead", createdBy: { id: "claude:adam", name: "Adam" }, state: "ready", attempt: "a-1", failures: 1, createdAt: at, ...more });

// A server that answers each message sent with what `answer` gives.
function fakeServer(answer: (m: DataLayerMessage) => OfficeServerMessage) {
  const sent: DataLayerMessage[] = [];
  const inbox: OfficeServerMessage[] = [];
  const link: SideLink = {
    send(m) {
      sent.push(m);
      inbox.push(answer(m));
    },
    next: async (wanted) => {
      const i = inbox.findIndex((m) => m.type === "error" || wanted(m));
      if (i < 0) throw new Error("the office server didn't answer in time");
      return inbox.splice(i, 1)[0] as never;
    },
    close: async () => {},
  };
  return { link, sent };
}

const report = { key: "toolu_1", task: "t-1", attempt: "a-1", outcome: "failed" as const, text: "  I built part 1. Its tests fail on Windows. The paths are left.  ", files: ["src/part1.ts"] };

test("a report goes once under the call's id, with its outcome, files and pull request; the agent is told to end its turn", async () => {
  const { link, sent } = fakeServer((m) => ({ type: "task", v, key: (m as { key: string }).key, task: task(), attempts: [] }));
  expect(await sendReport(link, { ...report, pr: "https://github.com/team/app/pull/7" })).toEqual({ text: reportedText({ task: "t-1", outcome: "failed" }) });
  expect(sent).toEqual([
    { type: "task-message", v, key: "toolu_1", task: "t-1", attempt: "a-1", kind: "report", outcome: "failed", text: "I built part 1. Its tests fail on Windows. The paths are left.", files: ["src/part1.ts"], pr: "https://github.com/team/app/pull/7" },
  ]);
  expect(reportedText({ task: "t-1", outcome: "failed" })).toMatch(/End your turn now, and don't poll/);
});

test("a second report from the same attempt is refused, and the agent is told what to do instead", async () => {
  const instead = "This attempt has ended, reported or cancelled, and can send nothing more for its task, so end your turn.";
  const { link } = fakeServer((m) => ({ type: "task-refused", v, key: (m as { key: string }).key, code: "attempt-ended", instead }));
  expect(await sendReport(link, { ...report, key: "toolu_2" })).toEqual({ text: notReportedText(instead), failed: true });
});

test("a report needs an outcome and its text, and names files and a pull request only as they should be", () => {
  expect(checkReport({ text: "Done." })).toMatch(/outcome/);
  expect(checkReport({ outcome: "partly", text: "Done." })).toMatch(/outcome/);
  expect(checkReport({ outcome: "succeeded", text: " " })).toMatch(/three sentences/);
  expect(checkReport({ outcome: "succeeded", text: "Done.", files: "src/a.ts" })).toMatch(/files/);
  expect(checkReport({ outcome: "succeeded", text: "Done.", pr: "javascript:alert(1)" })).toMatch(/http link/);
  expect(checkReport({ outcome: "succeeded", text: "Done.", files: ["src/a.ts"], pr: "https://github.com/team/app/pull/7" })).toBeNull();
});

test("the lead's note quotes the report, names its files and pull request, and says what it can do next", () => {
  const m: TaskReportMessage = {
    type: "task-report",
    v,
    task: task(),
    attempt: { id: "a-1", task: "t-1", session: "claude-code:s-2", state: "failed", outcome: "failed", startedAt: at, endedAt: at },
    text: "I built part 1.\nIts tests fail on Windows. The paths are left.",
    files: ["src/part1.ts"],
    pr: "https://github.com/team/app/pull/7",
  };
  expect(leadReportText(m)).toBe(
    [
      "Isoplan: session claude-code:s-2 reported task t-1 (attempt a-1): failed. Its report, as it wrote it:",
      "> I built part 1.",
      "> Its tests fail on Windows. The paths are left.",
      "Files it changed: src/part1.ts",
      "Its pull request: https://github.com/team/app/pull/7",
      "The task is ready for another attempt (1 of 3 failed): to try again, call start_session with task_id t-1.",
    ].join("\n"),
  );
  expect(leadReportText({ ...m, task: task({ state: "done" }), files: undefined, pr: undefined }).split("\n").at(-1)).toBe("The task is done.");
  expect(leadReportText({ ...m, task: task({ state: "failed", failures: 3 }) })).toMatch(/The task failed: 3 attempts failed/);
});

test("the lead's note for a session that stopped says to start its task again, or, at its third failed attempt, that the task failed", () => {
  const attempt = { id: "a-1", task: "t-1", session: "claude-code:s-2", state: "waiting" as const, outcome: null, startedAt: at };
  const m: TaskEscalationMessage = { type: "task-escalation", v, escalation: "e-1", task: task({ state: "waiting" }), attempt, reason: "The session's process ended before it reported.", stop: "exited" };
  expect(leadEscalationText(m).split("\n").at(-1)).toMatch(/call start_session with task_id t-1, which replaces that attempt/);
  expect(leadEscalationText({ ...m, task: task({ state: "failed", failures: 3 }), attempt: { ...attempt, state: "failed" } }).split("\n").at(-1)).toBe(
    "Its session stopped without reporting, so the task failed: 3 attempts failed, so it can't be tried again. Tell your person, or plan the work another way.",
  );
});

test("an escalation goes under the call's id with its reason and details, and a gate with its options, or a lead's with how many sessions; refused, the agent is told what to do instead", async () => {
  const { link, sent } = fakeServer((m) => {
    const key = (m as { key: string }).key;
    if (m.type === "task-gate") return key === "toolu_4" ? { type: "task-refused", v, key, code: "within-cap", instead: "This session may have 8 sessions running at once already, so start them without asking." } : { type: "gate", v, key, gate: "g-1", state: "open" };
    return { type: "task", v, key, task: task({ state: "waiting" }), attempts: [] };
  });
  expect(await sendEscalation(link, { key: "toolu_1", task: "t-1", attempt: "a-1", text: " I can't reach the database. ", details: "The tunnel refuses this key." })).toEqual({ text: escalatedText("t-1") });
  expect(await sendGate(link, { key: "toolu_2", task: "t-1", attempt: "a-1", text: "Drop the old column now?", options: [{ label: " Drop it now " }, { label: "Keep it", description: " Drop it next release. " }] })).toEqual({ text: gatedText("t-1") });
  expect(await sendGate(link, { key: "toolu_3", text: "Eight packages build apart.", sessions: 8 })).toEqual({ text: leadGatedText(8) });
  expect(sent).toEqual([
    { type: "task-message", v, key: "toolu_1", task: "t-1", attempt: "a-1", kind: "escalation", text: "I can't reach the database.", details: "The tunnel refuses this key." },
    { type: "task-gate", v, key: "toolu_2", question: "Drop the old column now?", task: "t-1", attempt: "a-1", options: [{ label: "Drop it now" }, { label: "Keep it", description: "Drop it next release." }] },
    { type: "task-gate", v, key: "toolu_3", question: "Eight packages build apart.", sessions: 8 },
  ]);
  expect(await sendGate(link, { key: "toolu_4", text: "More.", sessions: 8 })).toEqual({ text: notSentText("gate", "This session may have 8 sessions running at once already, so start them without asking."), failed: true });
});

test("an escalation needs its reason, and a gate its question and 2 to 4 options of their own, or a lead's how many sessions", () => {
  expect(checkEscalation({ text: " " })).toMatch(/reason/);
  expect(checkEscalation({ text: "Blocked.", details: 3 })).toMatch(/details/);
  expect(checkEscalation({ text: "Blocked." })).toBeNull();
  expect(checkGate({ text: "Which?", options: [{ label: "A" }] }, false)).toMatch(/2 to 4 options/);
  expect(checkGate({ text: "Which?", options: [{ label: "A" }, { label: "A" }] }, false)).toMatch(/label of its own/);
  expect(checkGate({ text: "Which?", options: [{ label: "A" }, { label: "B" }] }, false)).toBeNull();
  expect(checkGate({ text: "More.", sessions: 1 }, true)).toMatch(/whole number from 2/);
  expect(checkGate({ text: "More.", sessions: 8 }, true)).toBeNull();
});
