import { newFlowchartJob, newFlowchartStep, withTheWaysOutOfItsKind, type FlowchartStep, type FlowchartVariable } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { FlowchartValues } from "./flowchart-run-state.js";
import type { StepContext, StepHandler, StepResult } from "./flowchart-step-handlers.js";
import { LOGIC_STEP_HANDLERS } from "./flowchart-step-logic.js";

const variables: FlowchartVariable[] = [
  { id: "sent", name: "Emails sent", type: "number" },
  { id: "limit", name: "Daily limit", type: "number" },
  { id: "company", name: "Company", type: "text" },
  { id: "replied", name: "Replied", type: "yes-or-no" },
  { id: "stage", name: "Stage", type: "one-of", options: ["new", "contacted"] },
  { id: "companies", name: "Companies", type: "list" },
];
const job = { ...newFlowchartJob("Brightwater follow-ups"), variables };

function ran(step: FlowchartStep, values: FlowchartValues): StepResult {
  const handler = LOGIC_STEP_HANDLERS[step.kind] as StepHandler;
  const c: StepContext = { key: "brightwater-follow-ups", run: "run", save: "save", job: { ...job, steps: [newFlowchartStep("start", "start"), step] }, step, variables: values, of: [], try: 1, deadline: Infinity, limitAt: () => null };
  return handler(c) as StepResult;
}
const ifElse = (fields: object) => ({ ...newFlowchartStep("if-else", "check"), title: "Check", ...fields }) as FlowchartStep;

test("the start gives every counter's variable 0, and a counter adds one to its own", () => {
  const counter = { ...newFlowchartStep("counter", "count"), counts: "sent" } as FlowchartStep;
  const start = newFlowchartStep("start", "start");
  expect((LOGIC_STEP_HANDLERS.start as StepHandler)({ key: "k", run: "run", save: "save", job: { ...job, steps: [start, counter] }, step: start, variables: {}, of: [], try: 1, deadline: Infinity, limitAt: () => null })).toEqual({ wayOut: "next", sets: { sent: 0 } });
  expect(ran(counter, { sent: 4 })).toEqual({ wayOut: "next", sets: { sent: 5 } });
  expect(ran(counter, { sent: "4" })).toEqual({ failed: `"Counter" counts in "Emails sent", which doesn't hold a number.` });
});

test.each([
  ["is", 3, { fixed: 3 }, "true"],
  ["is", 3, { fixed: 4 }, "else"],
  ["is-not", 3, { fixed: 4 }, "true"],
  ["is-more-than", 3, { variable: "limit" }, "else"],
  ["is-less-than", 3, { variable: "limit" }, "true"],
  ["is-at-most", 20, { variable: "limit" }, "true"],
  ["is-at-least", 19, { variable: "limit" }, "else"],
] as const)("an if/else %s: %s against %j takes %s", (test_, sent, with_, wayOut) => {
  expect(ran(ifElse({ variable: "sent", test: test_, with: with_ }), { sent, limit: 20 })).toEqual({ wayOut });
});

test("an if/else tests text, yes or no and a one-of as they are, and whether text or a list is empty; one on a variable not set ends its path in words", () => {
  expect(ran(ifElse({ variable: "company", test: "is", with: { fixed: "Brightwater Studio" } }), { company: "Brightwater Studio" })).toEqual({ wayOut: "true" });
  expect(ran(ifElse({ variable: "replied", test: "is", with: { fixed: false } }), { replied: true })).toEqual({ wayOut: "else" });
  expect(ran(ifElse({ variable: "stage", test: "is-not", with: { fixed: "new" } }), { stage: "contacted" })).toEqual({ wayOut: "true" });
  expect(ran(ifElse({ variable: "company", test: "is-empty" }), { company: "" })).toEqual({ wayOut: "true" });
  expect(ran(ifElse({ variable: "companies", test: "is-empty" }), { companies: ["Brightwater Studio"] })).toEqual({ wayOut: "else" });
  expect(ran(ifElse({ variable: "sent", test: "is-less-than", with: { variable: "limit" } }), {})).toEqual({ failed: `"Check" can't use "Emails sent": no step has set it on this path.` });
  expect(ran(ifElse({ variable: "sent", test: "is-less-than", with: { variable: "limit" } }), { sent: 2 })).toEqual({ failed: `"Check" can't use "Daily limit": no step has set it on this path.` });
  expect(ran(ifElse({ variable: "company", test: "is-more-than", with: { fixed: 2 } }), { company: "Brightwater Studio" })).toEqual({ failed: `"Check" compares "Company" as a number, but it isn't one.` });
});

test("a switch takes its first own way out whose label is the value as text, a yes or no as yes or no, else otherwise", () => {
  const own = (id: string, label: string) => ({ id, label, to: null });
  const step = (variable: string, labels: [string, string][]) => withTheWaysOutOfItsKind({ id: "which", title: "Which", kind: "switch", variable, waysOut: labels.map(([id, label]) => own(id, label)) });
  expect(ran(step("stage", [["fresh", "new"], ["again", "contacted"]]), { stage: "contacted" })).toEqual({ wayOut: "again" });
  expect(ran(step("replied", [["yes", "yes"], ["no", "no"]]), { replied: false })).toEqual({ wayOut: "no" });
  expect(ran(step("sent", [["none", "0"], ["one", "1"]]), { sent: 1 })).toEqual({ wayOut: "one" });
  expect(ran(step("company", [["bright", "Brightwater Studio"]]), { company: "Harbour & Pine" })).toEqual({ wayOut: "otherwise" });
  expect(ran(step("company", [["bright", "Brightwater Studio"]]), {})).toEqual({ failed: `"Which" can't use "Company": no step has set it on this path.` });
  expect(ran(step("companies", [["bright", "Brightwater Studio"]]), { companies: [] })).toEqual({ failed: `"Which" can't match "Companies", which is a list.` });
});
