import { expect, test } from "vitest";
import { forEachesLeftAt, stepsARunCanReach } from "./flowchart-reach.js";
import { newFlowchartJob, type FlowchartJob } from "./flowchart-job.js";
import { newFlowchartStep, type FlowchartStep } from "./flowchart-steps.js";

/** A step with its ways out joined, by id, to the steps named. */
const joined = (step: FlowchartStep, to: Record<string, string>): FlowchartStep => ({ ...step, waysOut: step.waysOut.map((wayOut) => ({ ...wayOut, to: to[wayOut.id] ?? null })) });

/** Start → outer for each; its each → inner for each; the inner's each → "work", whose next leaves both for "after-outer"; inner done → "after-inner"; outer done → "after-outer". "unreached" has no arrow in. */
const nested = (): FlowchartJob => ({
  ...newFlowchartJob("Nested"),
  steps: [
    joined(newFlowchartStep("start", "start"), { next: "outer" }),
    joined(newFlowchartStep("for-each", "outer"), { each: "inner", done: "after-outer" }),
    joined(newFlowchartStep("for-each", "inner"), { each: "work", done: "after-inner" }),
    joined(newFlowchartStep("counter", "work"), { next: "after-outer" }),
    joined(newFlowchartStep("counter", "after-inner"), {}),
    joined(newFlowchartStep("counter", "after-outer"), {}),
    joined(newFlowchartStep("counter", "unreached"), { next: "work" }),
  ],
});

test("forEachesLeftAt names the for eaches whose done arrow leads to a step, on nested for eaches", () => {
  expect(forEachesLeftAt(nested(), "after-outer")).toEqual(["outer"]);
  expect(forEachesLeftAt(nested(), "after-inner")).toEqual(["inner"]);
  expect(forEachesLeftAt(nested(), "work")).toEqual([]);
});

test("a run reaches the steps an arrow from the start leads to, and no other", () => {
  expect([...stepsARunCanReach(nested())].sort()).toEqual(["after-inner", "after-outer", "inner", "outer", "start", "work"]);
});
