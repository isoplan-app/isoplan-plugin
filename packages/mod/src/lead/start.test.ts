// Starting a session for a task (isoplan-app#253): startSession against a fake office server on a
// fake side link, and what the agent is told of each answer.

import { PROTOCOL_VERSION, type DataLayerMessage, type OfficeServerMessage, type TaskFact } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { SideLink } from "../handoff/connection.js";
import { checkStart, startSession } from "./start.js";
import { floorUrl, NOT_ALLOWED, refusedText, startedText, waitingText } from "./text.js";

const task = (id: string, more: Partial<TaskFact> = {}): TaskFact => ({ id, spec: "Build part 1.", deps: [], lead: "claude-code:lead", createdBy: { id: "claude:adam", name: "Adam" }, state: "ready", attempt: null, failures: 0, createdAt: "2026-11-26T12:00:00.000Z", ...more });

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

const v = PROTOCOL_VERSION;

test("a new task is created, then started under the call's id; the agent is told the session it started", async () => {
  const { link, sent } = fakeServer((m) =>
    m.type === "task-create"
      ? { type: "task", v, key: m.key, task: task("t-1"), attempts: [] }
      : { type: "task", v, key: (m as { key: string }).key, task: task("t-1", { state: "working", attempt: "a-1" }), attempts: [], start: { state: "started", session: "claude-code:s-2" } },
  );
  const told = await startSession(link, { key: "toolu_1", spec: "  Build part 1.  ", deps: ["t-0"] });
  expect(sent).toEqual([
    { type: "task-create", v, key: "toolu_1:create", spec: "Build part 1.", deps: ["t-0"] },
    { type: "task-start", v, key: "toolu_1", task: "t-1" },
  ]);
  expect(told).toEqual({ text: startedText({ session: "claude-code:s-2", task: "t-1", attempt: "a-1" }) });
});

test("another attempt at a task names it; a start past the cap waits, and a refusal says what to do instead", async () => {
  const waiting = fakeServer((m) => ({ type: "task", v, key: (m as { key: string }).key, task: task("t-4"), attempts: [], start: { state: "waiting", running: 4, cap: 4 } }));
  expect(await startSession(waiting.link, { key: "toolu_2", task: "t-4", deps: [] })).toEqual({ text: waitingText({ task: "t-4", running: 4, cap: 4 }) });
  expect(waiting.sent.map((m) => m.type)).toEqual(["task-start"]);

  const instead = "This session's person hasn't let it start sessions yet, so ask them to allow it.";
  const refused = fakeServer((m) => ({ type: "task-refused", v, key: (m as { key: string }).key, code: "not-allowed", instead }));
  expect(await startSession(refused.link, { key: "toolu_3", task: "t-4", deps: [] })).toEqual({ text: refusedText({ task: "t-4", instead }), failed: true });
});

test("a call with no task is refused before anything is sent, and the floor's address comes from the office's", () => {
  expect(checkStart({ key: "k", deps: [] })).toMatch(/Give the task/);
  expect(checkStart({ key: "k", spec: "x".repeat(4001), deps: [] })).toMatch(/too long/);
  expect(checkStart({ key: "k", spec: "Build it.", deps: [] })).toBeNull();
  expect(floorUrl("wss://office.example/data-layer")).toBe("https://office.example/");
  expect(NOT_ALLOWED).toMatch(/allows it from Isoplan's offer on the floor/);
});
