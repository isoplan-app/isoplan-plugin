import { expect, test } from "vitest";
import { FlowchartJobChangeSchema, FlowchartJobOperationSchema } from "./flowchart-job-operations.js";
import { newFlowchartStep } from "./flowchart-steps.js";

const NEW_ID = "0b6f9c1e-3d4a-4c2b-9e8f-7a6b5c4d3e2f";
const issuePaths = (value: unknown) => FlowchartJobOperationSchema.safeParse(value).error?.issues.map((issue) => issue.path) ?? [];

test("a step is carried without its kind's ways out", () => {
  const { waysOut: _, ...review } = newFlowchartStep("review", NEW_ID);
  expect(FlowchartJobOperationSchema.parse({ op: "add-step", step: review })).toEqual({ op: "add-step", step: review });
  expect(FlowchartJobOperationSchema.safeParse({ op: "change-step", step: { ...review, waysOut: [] } }).success).toBe(true);
});

test.each<[string, unknown, (string | number)[]]>([
  ["a step", { op: "add-step", step: newFlowchartStep("ai", "write-the-email") }, ["step", "id"]],
  ["a variable", { op: "add-variable", variable: { id: "email", name: "Email", type: "text" } }, ["variable", "id"]],
  ["a section", { op: "add-section", section: { id: "drafts", title: "Drafts" } }, ["section", "id"]],
  ["a step with an uppercase UUID", { op: "add-step", step: newFlowchartStep("ai", NEW_ID.toUpperCase()) }, ["step", "id"]],
])("an add of %s whose id isn't a lowercase UUID is refused at its id", (_, value, path) => {
  expect(issuePaths(value)).toContainEqual(path);
});

test("a change to a step, variable or section already in a job may keep a readable id", () => {
  expect(FlowchartJobOperationSchema.safeParse({ op: "change-step", step: newFlowchartStep("ai", "write-the-email") }).success).toBe(true);
  expect(FlowchartJobOperationSchema.safeParse({ op: "change-variable", variable: { id: "email", name: "Email", type: "text" } }).success).toBe(true);
});

test("a change names the rev it was made on", () => {
  const operation = { op: "remove-step", step: "write" };
  expect(FlowchartJobChangeSchema.parse({ rev: 0, operation })).toEqual({ rev: 0, operation });
  expect(FlowchartJobChangeSchema.safeParse({ rev: -1, operation }).success).toBe(false);
  expect(FlowchartJobChangeSchema.safeParse({ operation }).success).toBe(false);
});
