import { expect, test } from "vitest";
import { FlowchartJobSchema, MAX_FLOWCHART_JOB_LENGTH, newFlowchartJob, type FlowchartJob } from "./flowchart-job.js";
import { newFlowchartStep, type FlowchartStep } from "./flowchart-steps.js";

/** Start → write (an AI step) → ask (a review step), in the section "drafts", with the variable "email". */
const job = (): FlowchartJob => {
  const start = newFlowchartStep("start", "start");
  const write = { ...newFlowchartStep("ai", "write"), brief: "Write the email.", outputs: ["email"], section: "drafts" };
  const ask = { ...newFlowchartStep("review", "ask"), shows: ["email"], section: "drafts" };
  start.waysOut[0]!.to = "write";
  write.waysOut[0]!.to = "ask";
  return {
    ...newFlowchartJob("Outreach"),
    variables: [{ id: "email", name: "Email", type: "text" }],
    sections: [{ id: "drafts", title: "Drafts" }],
    steps: [start, write, ask],
  };
};
const issuePaths = (value: unknown) => FlowchartJobSchema.safeParse(value).error?.issues.map((issue) => issue.path) ?? [];
const withSteps = (change: (steps: FlowchartStep[]) => FlowchartStep[]) => {
  const value = job();
  return { ...value, steps: change(value.steps) };
};

test("a job, and a new one with only its start, parse", () => {
  expect(FlowchartJobSchema.parse(job())).toEqual(job());
  expect(FlowchartJobSchema.parse(newFlowchartJob("Outreach"))).toEqual(newFlowchartJob("Outreach"));
});

test.each<[string, unknown, (string | number)[]]>([
  ["a step id used twice", withSteps((steps) => [...steps, { ...steps[1]!, waysOut: [{ id: "next", label: "", to: null }] }]), ["steps", 3, "id"]],
  ["a variable id used twice", { ...job(), variables: [...job().variables, { id: "email", name: "Email again", type: "text" }] }, ["variables", 1, "id"]],
  ["a section id used twice", { ...job(), sections: [...job().sections, { id: "drafts", title: "More" }] }, ["sections", 1, "id"]],
  ["no start", withSteps((steps) => steps.slice(1)), ["steps"]],
  ["a second start", withSteps((steps) => [...steps, newFlowchartStep("start", "again")]), ["steps", 3, "kind"]],
  ["an arrow to a step the job hasn't", withSteps(([start, ...rest]) => [{ ...start!, waysOut: [{ id: "next", label: "", to: "gone" }] }, ...rest]), ["steps", 0, "waysOut", 0, "to"]],
  ["an arrow into the start", withSteps(([start, write, ask]) => [start!, { ...write!, waysOut: [{ id: "next", label: "", to: "start" }] }, ask!]), ["steps", 1, "waysOut", 0, "to"]],
  ["a section the job hasn't", withSteps(([start, ...rest]) => [{ ...start!, section: "gone" }, ...rest]), ["steps", 0, "section"]],
])("%s is refused at its path", (_, value, path) => {
  expect(issuePaths(value)).toEqual([path]);
});

test("an id is used once in its own list: a variable and a section may share one", () => {
  expect(FlowchartJobSchema.safeParse({ ...job(), sections: [{ id: "email", title: "Email" }, ...job().sections] }).success).toBe(true);
});

test("a variable or a step that is gone stays named, for the check to name it", () => {
  const learn = { ...newFlowchartStep("feedback", "learn"), correction: "gone", improves: ["removed-step"] };
  const value = withSteps((steps) => [...steps, learn]);
  expect(FlowchartJobSchema.parse(value).steps[3]).toEqual(learn);
});

test("a job given a model or a repo of its own parses without it", () => {
  const parsed = FlowchartJobSchema.parse({ ...job(), model: "opus", repo: { id: "github.com/northwind-studio/site", name: "site" } });
  expect(parsed).toEqual(job());
});

test("a job longer than MAX_FLOWCHART_JOB_LENGTH is refused", () => {
  const brief = "x".repeat(8_000);
  const count = Math.ceil(MAX_FLOWCHART_JOB_LENGTH / brief.length);
  const value = withSteps((steps) => [...steps, ...Array.from({ length: count }, (_, i) => ({ ...newFlowchartStep("ai", `long-${i}`), brief }))]);
  expect(issuePaths(value)).toEqual([[]]);
  expect(FlowchartJobSchema.safeParse(withSteps((steps) => [...steps, ...value.steps.slice(3, count)])).success).toBe(true);
});
