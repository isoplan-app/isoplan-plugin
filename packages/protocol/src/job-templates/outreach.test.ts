import { expect, test } from "vitest";
import { applyFlowchartJobOperation } from "../apply-flowchart-job-operation.js";
import { checkFlowchartJob } from "../flowchart-check.js";
import type { FlowchartJob } from "../flowchart-job.js";
import { forEachesLeftAt, stepsARunCanReach } from "../flowchart-reach.js";
import { FLOWCHART_STEP_KINDS } from "../flowchart-steps.js";
import outreach from "./outreach.json" with { type: "json" };
import { outreachFlowchartJob } from "./outreach.js";

/** The steps a path given one by a for each's `each` can reach before it leaves, the for each itself left out. */
function stepsReachedFromEach(job: FlowchartJob): Set<string> {
  const byId = new Map(job.steps.map((step) => [step.id, step]));
  const reached = new Set<string>();
  const toVisit = job.steps.flatMap((step) => (step.kind === "for-each" ? step.waysOut.filter((wayOut) => wayOut.id === "each" && wayOut.to !== null).map((wayOut) => wayOut.to!) : []));
  for (let id = toVisit.pop(); id !== undefined; id = toVisit.pop()) {
    if (reached.has(id) || byId.get(id)?.kind === "for-each" || forEachesLeftAt(job, id).length > 0) continue;
    reached.add(id);
    for (const wayOut of byId.get(id)?.waysOut ?? []) if (wayOut.to !== null) toVisit.push(wayOut.to);
  }
  return reached;
}

test("it parses, with its 59 steps", () => {
  expect(outreachFlowchartJob().steps).toHaveLength(59);
});

test("the check finds nothing, with no list of tools and with a list holding each tool it names", () => {
  const job = outreachFlowchartJob();
  const tools = [...new Set(job.steps.flatMap((step) => (step.kind === "ai" ? step.tools : step.kind === "tool" && step.tool !== undefined ? [step.tool] : [])))];
  expect(checkFlowchartJob(job)).toEqual([]);
  expect(checkFlowchartJob(job, tools.map((name) => ({ name })))).toEqual([]);
});

test("a run can reach every step", () => {
  const job = outreachFlowchartJob();
  expect(stepsARunCanReach(job)).toEqual(new Set(job.steps.map((step) => step.id)));
});

test("it holds every kind of step, both feedback steps for each draft, and 48 hours on each review step", () => {
  const job = outreachFlowchartJob();
  expect(new Set(job.steps.map((step) => step.kind))).toEqual(new Set(FLOWCHART_STEP_KINDS));
  const reviews = job.steps.flatMap((step) => (step.kind === "review" ? [step] : []));
  const learnsFrom = new Set(job.steps.flatMap((step) => (step.kind === "feedback" && step.correction !== undefined ? [step.correction] : [])));
  for (const review of reviews) expect(review.waitsForHours).toBe(48);
  const drafts = reviews.filter((review) => review.as === "draft");
  expect(drafts).toHaveLength(2);
  for (const draft of drafts) {
    expect(learnsFrom.has(draft.givesWhatWasChanged!)).toBe(true);
    expect(learnsFrom.has(draft.givesTheCorrection!)).toBe(true);
  }
  expect(reviews.some((review) => review.as === "question")).toBe(true);
});

test("every tool step says what it needs, and every AI step a for each's one reaches has inputs", () => {
  const job = outreachFlowchartJob();
  for (const step of job.steps) if (step.kind === "tool") expect(step.needs, step.id).toBeTruthy();
  const reachedFromEach = stepsReachedFromEach(job);
  for (const step of job.steps) if (step.kind === "ai" && reachedFromEach.has(step.id)) expect(step.inputs.length, step.id).toBeGreaterThan(0);
});

test("only list-companies-waiting leaves a for each, and it leaves for-each-agency", () => {
  const job = outreachFlowchartJob();
  for (const step of job.steps) expect(forEachesLeftAt(job, step.id), step.id).toEqual(step.id === "list-companies-waiting" ? ["for-each-agency"] : []);
});

test("with the companies still waiting listed by hand at a review step, the check still finds nothing (#420's \"I'll do this part myself\")", () => {
  const changed = applyFlowchartJobOperation(outreachFlowchartJob(), {
    op: "change-step",
    step: {
      id: "list-companies-waiting",
      kind: "review",
      title: "List the companies still waiting",
      section: "what-came-back",
      as: "question",
      shows: ["companies-waiting"],
      canChange: ["companies-waiting"],
      correctionOn: [],
      waysOut: [{ id: "listed", label: "Listed", to: "for-each-company-waiting" }],
    },
  });
  if (!changed.ok) throw new Error(changed.says);
  expect(checkFlowchartJob(changed.job)).toEqual([]);
  expect(forEachesLeftAt(changed.job, "list-companies-waiting")).toEqual(["for-each-agency"]);
});

test("its text holds no address and no link", () => {
  const text = JSON.stringify(outreach);
  expect(text).not.toContain("@");
  expect(text).not.toContain("://");
});

test("two calls give two objects", () => {
  const first = outreachFlowchartJob();
  const second = outreachFlowchartJob();
  expect(second).not.toBe(first);
  first.steps[0]!.title = "Changed";
  expect(second.steps[0]!.title).toBe("Start");
  expect(outreachFlowchartJob().steps[0]!.title).toBe("Start");
});
