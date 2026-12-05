import { expect, test } from "vitest";
import { FlowchartIdSchema, NewFlowchartIdSchema } from "./flowchart-ids.js";

test.each([
  ["write-the-email", true],
  ["0", true],
  ["a".repeat(63), true],
  ["a".repeat(64), false],
  ["-write", false],
  ["Write", false],
  ["write_the_email", false],
  ["", false],
])("%s is a flowchart id: %s", (id, valid) => {
  expect(FlowchartIdSchema.safeParse(id).success).toBe(valid);
});

test("an id an operation adds is a lowercase UUID, never a readable id", () => {
  const id = crypto.randomUUID();
  expect(NewFlowchartIdSchema.safeParse(id).success).toBe(true);
  expect(NewFlowchartIdSchema.safeParse(id.toUpperCase()).success).toBe(false);
  expect(NewFlowchartIdSchema.safeParse("write-the-email").success).toBe(false);
});
