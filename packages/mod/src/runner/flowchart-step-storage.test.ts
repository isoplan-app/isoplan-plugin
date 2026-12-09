// The get, set and remove steps (flowchart-step-storage.ts) against a stand-in office that answers
// each request the client (employee-storage-client.ts) sends it.

import path from "node:path";
import { newFlowchartJob, newFlowchartStep, PROTOCOL_VERSION, type EmployeeStorageAnswerMessage, type EmployeeStorageRequestMessage, type FlowchartStep, type FlowchartValue, type FlowchartVariable } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { tempRoot } from "../data-layer/fixture.js";
import { createEmployeeStorageClient } from "./employee-storage-client.js";
import type { FlowchartValues } from "./flowchart-run-state.js";
import type { StepContext, StepHandler, StepResult } from "./flowchart-step-handlers.js";
import { storageStepHandlers } from "./flowchart-step-storage.js";

const KEY = "kestrel-outreach";
const EMPLOYEE = "3f6b1c2d-8a4e-4b7f-9c1d-2e3f4a5b6c7d";
const SERVER = "https://office.kestrel.example";
const RUN = "5d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a";

const variables: FlowchartVariable[] = [
  { id: "agency", name: "Agency", type: "text" },
  { id: "sent", name: "Emails sent", type: "number" },
  { id: "found", name: "Found", type: "yes-or-no" },
  { id: "stage", name: "Stage", type: "one-of", options: ["new", "contacted"] },
  { id: "agencies", name: "Agencies", type: "list" },
  { id: "note", name: "Note", type: "text" },
];
const job = { ...newFlowchartJob("Kestrel outreach"), variables };

/** A storage step of `kind`, titled `title`, with `fields`. */
const step = (kind: "get" | "set" | "remove", title: string, fields: object) => ({ ...newFlowchartStep(kind, kind), title, ...fields }) as FlowchartStep;

/** A stand-in office keeping values by key, which answers what it takes unless `down`; and the steps' handlers through the client. */
function office(o: { down?: boolean; waitSeconds?: number } = {}) {
  const kept = new Map<string, FlowchartValue>();
  const sent: EmployeeStorageRequestMessage[] = [];
  const logs: string[] = [];
  const client = createEmployeeStorageClient({
    employeesDir: tempRoot(),
    employeeOfRun: (dir) => (path.basename(path.dirname(path.dirname(dir))) === KEY ? { employee: EMPLOYEE, server: SERVER } : null),
    storageWaitSeconds: async () => o.waitSeconds ?? 5,
    send: (server, m: RunnerEmployeeBuilderMessage) => {
      if (o.down || m.type !== "employee-storage-request") return false;
      sent.push(m);
      const had = m.key !== undefined && kept.has(m.key);
      const value = m.key === undefined ? undefined : kept.get(m.key);
      let more: Partial<EmployeeStorageAnswerMessage> = {};
      if (m.op === "get") more = had ? { found: true, value } : {};
      if (m.op === "set") kept.set(m.key!, m.value!);
      if (m.op === "add") {
        if (had && typeof value !== "number") more = { refused: "not-a-number" };
        else {
          kept.set(m.key!, ((value as number | undefined) ?? 0) + (m.value as number));
          more = { ...(had && { found: true as const }), value: kept.get(m.key!) };
        }
      }
      if (m.op === "remove") {
        if (had) more = { found: true };
        kept.delete(m.key!);
      }
      setImmediate(() => client.answered(server, { type: "employee-storage-answer", v: PROTOCOL_VERSION, id: m.id, ...more }));
      return true;
    },
    scan: async (text) => (text.includes("sk-live-") ? "test secret" : null),
    check: async () => ({ ok: true }),
    log: (text) => void logs.push(text),
  });
  const handlers = storageStepHandlers(client);
  const ran = (s: FlowchartStep, values: FlowchartValues = {}, trial = false): Promise<StepResult> => {
    const c: StepContext = { key: KEY, run: RUN, ...(trial && { trial: true as const }), job: { ...job, steps: [newFlowchartStep("start", "start"), s] }, step: s, variables: values, of: [], try: 1, deadline: Infinity, limitAt: () => null };
    return (handlers[s.kind as "get"] as StepHandler)(c) as Promise<StepResult>;
  };
  return { kept, sent, logs, ran };
}

test("a get gives the value kept and whether one was, else its variable's empty value by type, a one-of left as it is; a value that doesn't fit its variable fails it", async () => {
  const t = office();
  t.kept.set("sent", 4);
  const get = (key: string, gives: string) => step("get", "Read it", { key: [{ text: key }], givesTheValue: gives, givesWhetherFound: "found" });
  expect(await t.ran(get("sent", "sent"))).toEqual({ wayOut: "next", sets: { sent: 4, found: true } });
  expect(await t.ran(get("nothing", "note"))).toEqual({ wayOut: "next", sets: { note: "", found: false } });
  expect(await t.ran(get("nothing", "sent"))).toEqual({ wayOut: "next", sets: { sent: 0, found: false } });
  expect(await t.ran(get("nothing", "agencies"))).toEqual({ wayOut: "next", sets: { agencies: [], found: false } });
  expect(await t.ran(get("nothing", "stage"))).toEqual({ wayOut: "next", sets: { found: false } });
  t.kept.set("stage", "met");
  expect(await t.ran(get("stage", "stage"))).toEqual({ failed: `What is kept under "stage" can't go in "Stage": "Stage" holds one of: new, contacted.` });

  // A set keeps for its days, an add adds as one act on the office, a remove removes.
  expect(await t.ran(step("set", "Keep it", { key: [{ text: "stage" }], value: { fixed: "new" }, how: "replace", keptForDays: 30 }))).toEqual({ wayOut: "next" });
  expect(t.sent.at(-1)).toMatchObject({ op: "set", key: "stage", value: "new", keptForDays: 30, employee: EMPLOYEE, run: RUN });
  expect(await t.ran(step("set", "Count it", { key: [{ text: "sent" }], value: { variable: "sent" }, how: "add" }), { sent: 2 })).toEqual({ wayOut: "next" });
  expect(t.kept.get("sent")).toBe(6);
  expect(await t.ran(step("set", "Count it", { key: [{ text: "stage" }], value: { fixed: 1 }, how: "add" }))).toEqual({ failed: `"Count it" can't add to what is kept under "stage": it isn't a number.` });
  expect(await t.ran(step("remove", "Forget it", { key: [{ text: "sent" }] }))).toEqual({ wayOut: "next" });
  expect(t.kept.has("sent")).toBe(false);
});

test("a key is its parts joined, a variable's value as text; a part from a list or a variable not set fails the step in words", async () => {
  const t = office();
  const key = [{ text: "set-aside:" }, { variable: "agency" }, { text: ":" }, { variable: "found" }];
  expect(await t.ran(step("set", "Set it aside", { key, value: { fixed: "dropped" }, how: "replace" }), { agency: "Harbour & Pine", found: true })).toEqual({ wayOut: "next" });
  expect(t.kept.get("set-aside:Harbour & Pine:yes")).toBe("dropped");
  expect(await t.ran(step("get", "Set aside before?", { key, givesWhetherFound: "found" }), { agency: "Northgate Bakery", found: true })).toEqual({ wayOut: "next", sets: { found: false } });
  expect(await t.ran(step("remove", "Forget it", { key: [{ variable: "agencies" }] }), { agencies: ["Harbour & Pine"] })).toEqual({ failed: `"Forget it" can't make its key from "Agencies", which is a list.` });
  expect(await t.ran(step("remove", "Forget it", { key }), { found: true })).toEqual({ failed: `"Forget it" can't use "Agency": no step has set it on this path.` });
  expect(t.sent).toHaveLength(2);
});

test("with the office out of reach the step fails once its wait is over, and nothing was sent", async () => {
  const t = office({ down: true, waitSeconds: 0.3 });
  const startedAt = Date.now();
  expect(await t.ran(step("get", "Where did we get to?", { key: [{ text: "place-reached" }], givesTheValue: "note" }))).toEqual({ failed: `The office couldn't be reached within 0.3 seconds, so nothing "Where did we get to?" asks of the employee's storage was sent.` });
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(250);
  expect(t.sent).toEqual([]);
});

test("a value that matches a secret pattern fails the step and nothing is sent; the runner log names the pattern", async () => {
  const t = office();
  expect(await t.ran(step("set", "Keep the key", { key: [{ text: "api" }], value: { variable: "note" }, how: "replace" }), { note: "sk-live-1234" })).toEqual({ failed: `What "Keep the key" would keep matched a secret pattern, so nothing was sent: the runner log on this computer says which.` });
  expect(t.sent).toEqual([]);
  expect(t.logs.join("\n")).toContain("test secret");
});

test("a trial run's set, add and remove are kept for it alone and only shown, with what they would have sent; its gets read them first, else the office's for real", async () => {
  const t = office();
  t.kept.set("sent", 4);
  t.kept.set("place-reached", "Leeds");
  const trial = (s: FlowchartStep, values: FlowchartValues = {}) => t.ran(s, values, true);
  const get = (key: string, gives: string) => step("get", "Read it", { key: [{ text: key }], givesTheValue: gives, givesWhetherFound: "found" });

  expect(await trial(step("set", "Count it", { key: [{ text: "sent" }], value: { fixed: 3 }, how: "add" }))).toEqual({ wayOut: "next", tookIn: [{ name: "Key", value: "sent" }, { name: "Value", value: 3 }], onlyShown: true });
  expect(await trial(get("sent", "sent"))).toEqual({ wayOut: "next", sets: { sent: 7, found: true } });
  expect(await trial(step("set", "Move on", { key: [{ text: "place-reached" }], value: { variable: "note" }, how: "replace", keptForDays: 3 }), { note: "York" })).toEqual({ wayOut: "next", tookIn: [{ name: "Key", value: "place-reached" }, { name: "Value", value: "York" }, { name: "Kept for days", value: 3 }], onlyShown: true });
  expect(await trial(get("place-reached", "note"))).toEqual({ wayOut: "next", sets: { note: "York", found: true } });
  expect(await trial(step("remove", "Forget it", { key: [{ text: "place-reached" }] }))).toEqual({ wayOut: "next", tookIn: [{ name: "Key", value: "place-reached" }], onlyShown: true });
  expect(await trial(get("place-reached", "note"))).toEqual({ wayOut: "next", sets: { note: "", found: false } });

  // The office was only asked, as a trial run, and keeps what it kept.
  expect(t.sent.map((m) => [m.op, m.key, m.trial])).toEqual([["get", "sent", true]]);
  expect(Object.fromEntries(t.kept)).toEqual({ sent: 4, "place-reached": "Leeds" });
});
