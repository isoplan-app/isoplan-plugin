import { expect, test } from "vitest";
import {
  FLOWCHART_STEP_KINDS,
  FlowchartStepSchema,
  newFlowchartStep,
  withTheWaysOutOfItsKind,
  type FlowchartStep,
  type FlowchartStepKind,
} from "./flowchart-steps.js";
import type { FlowchartWayOut } from "./flowchart-step-parts.js";

const WAYS_OUT_OF_A_NEW_STEP: Record<FlowchartStepKind, string[]> = {
  start: ["next"],
  ai: ["next"],
  tool: ["next"],
  review: ["approve", "reject", "skip", "no-answer"],
  "if-else": ["true", "else"],
  switch: ["otherwise"],
  "for-each": ["each", "done"],
  counter: ["next"],
  feedback: ["next"],
  get: ["next"],
  set: ["next"],
  remove: ["next"],
};
const CAN_FAIL: FlowchartStepKind[] = ["ai", "tool", "feedback", "get", "set", "remove"];

const wayOut = (id: string, label: string, to: string | null = null): FlowchartWayOut => ({ id, label, to });
const issuePaths = (step: unknown) => FlowchartStepSchema.safeParse(step).error?.issues.map((issue) => issue.path) ?? [];

test.each(FLOWCHART_STEP_KINDS)("a %s step as first placed, half-made, parses with its kind's ways out and no arrows", (kind) => {
  const step = newFlowchartStep(kind, "s");
  expect(FlowchartStepSchema.parse(step)).toEqual(step);
  expect(step.waysOut.map((w) => w.id)).toEqual(WAYS_OUT_OF_A_NEW_STEP[kind]);
  expect(step.waysOut.every((w) => w.to === null)).toBe(true);
});

test.each(FLOWCHART_STEP_KINDS)("a %s step may have a way out for failing only if it is an AI, tool, feedback, get, set or remove step", (kind) => {
  const step = newFlowchartStep(kind, "s");
  const failing = { ...step, waysOut: [...step.waysOut, wayOut("failed", "if it fails")] };
  expect(FlowchartStepSchema.safeParse(failing).success).toBe(CAN_FAIL.includes(kind));
});

test.each<[string, FlowchartStep]>([
  ["an if/else's in the wrong order", { ...newFlowchartStep("if-else", "s"), waysOut: [wayOut("else", "else"), wayOut("true", "true")] }],
  ["a counter's with another label", { ...newFlowchartStep("counter", "s"), waysOut: [wayOut("next", "then")] }],
  ["a for each's with one missing", { ...newFlowchartStep("for-each", "s"), waysOut: [wayOut("each", "each one")] }],
  ["a review step's without no-answer", { ...newFlowchartStep("review", "s"), waysOut: [wayOut("approve", "Approve")] }],
  ["a switch's with a fixed id of its own", { ...newFlowchartStep("switch", "s"), waysOut: [wayOut("next", "next"), wayOut("otherwise", "otherwise")] }],
  ["an AI step's with failed first", { ...newFlowchartStep("ai", "s"), waysOut: [wayOut("failed", "if it fails"), wayOut("next", "")] }],
])("%s are refused at waysOut", (_, step) => {
  expect(issuePaths(step)).toEqual([["waysOut"]]);
});

test("a way out's id is used once in its step", () => {
  const step = { ...newFlowchartStep("review", "s"), waysOut: [wayOut("yes", "Yes"), wayOut("yes", "Also yes"), wayOut("no-answer", "no answer in time")] };
  expect(issuePaths(step)).toEqual([["waysOut", 1, "id"]]);
});

test("a step gives why it failed only with a way out for failing", () => {
  const step = { ...newFlowchartStep("set", "s"), givesWhyItFailed: "why" };
  expect(issuePaths(step)).toEqual([["givesWhyItFailed"]]);
  expect(FlowchartStepSchema.safeParse({ ...step, waysOut: [wayOut("next", ""), wayOut("failed", "if it fails")] }).success).toBe(true);
});

test("withTheWaysOutOfItsKind adds what is missing, drops what the kind hasn't, resets labels and order, and keeps every arrow", () => {
  const ifElse = Object.freeze({ id: "s", title: "Qualifies?", kind: "if-else" as const, test: "is" as const, waysOut: [wayOut("else", "no", "b"), wayOut("maybe", "", "c")] });
  expect(withTheWaysOutOfItsKind(ifElse).waysOut).toEqual([wayOut("true", "true"), wayOut("else", "else", "b")]);
  expect(ifElse.waysOut[0]).toEqual(wayOut("else", "no", "b"));

  const switchStep = { ...newFlowchartStep("switch", "s"), waysOut: [wayOut("otherwise", "", "z"), wayOut("a", "A", "x"), wayOut("each", "each one", "y")] };
  expect(withTheWaysOutOfItsKind(switchStep).waysOut).toEqual([wayOut("a", "A", "x"), wayOut("otherwise", "otherwise", "z")]);
});

test("withTheWaysOutOfItsKind gives a step sent with no ways out its kind's", () => {
  for (const kind of FLOWCHART_STEP_KINDS) {
    const { waysOut, ...sent } = newFlowchartStep(kind, "s");
    expect(withTheWaysOutOfItsKind(sent).waysOut).toEqual(kind === "review" ? [wayOut("no-answer", "no answer in time")] : waysOut);
  }
});

test("withTheWaysOutOfItsKind keeps a way out for failing that is there, and drops why it failed with one that isn't", () => {
  const ai = { ...newFlowchartStep("ai", "s"), givesWhyItFailed: "why" };
  const failing = withTheWaysOutOfItsKind({ ...ai, waysOut: [wayOut("failed", "", "retry"), wayOut("next", "", "on")] });
  expect(failing).toMatchObject({ givesWhyItFailed: "why", waysOut: [wayOut("next", "", "on"), wayOut("failed", "if it fails", "retry")] });
  expect("givesWhyItFailed" in withTheWaysOutOfItsKind(ai)).toBe(false);
});

test("a review step always has no-answer, last", () => {
  const review = withTheWaysOutOfItsKind({ id: "s", title: "Ask", kind: "review", as: "question", shows: [], canChange: [], correctionOn: [], waysOut: [wayOut("yes", "Yes", "t")] });
  expect(review.waysOut).toEqual([wayOut("yes", "Yes", "t"), wayOut("no-answer", "no answer in time")]);
  expect(FlowchartStepSchema.safeParse(review).success).toBe(true);
});
