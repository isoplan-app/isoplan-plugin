import { expect, test } from "vitest";
import {
  FlowchartValueSchema,
  FlowchartVariableSchema,
  MAX_LIST_ITEM_LENGTH,
  MAX_LIST_ITEMS,
  MAX_VARIABLE_TEXT_LENGTH,
  whyAValueDoesNotFit,
  type FlowchartVariableType,
} from "./flowchart-values.js";

const longest = { text: "x".repeat(MAX_VARIABLE_TEXT_LENGTH), list: Array<string>(MAX_LIST_ITEMS).fill("x".repeat(MAX_LIST_ITEM_LENGTH)) };

test.each<[string, FlowchartVariableType, unknown, boolean]>([
  ["text", "text", "Leeds", true],
  ["the longest text", "text", longest.text, true],
  ["text one too long", "text", longest.text + "x", false],
  ["a number", "text", 3, false],
  ["a number", "number", 3.5, true],
  ["infinity", "number", Infinity, false],
  ["a number as text", "number", "3", false],
  ["no", "yes-or-no", false, true],
  ['"no"', "yes-or-no", "no", false],
  ["a list", "list", ["a", "b"], true],
  ["an empty list", "list", [], true],
  ["the longest list", "list", longest.list, true],
  ["a list one item too long", "list", [...longest.list, "x"], false],
  ["a list with an item too long", "list", ["x".repeat(MAX_LIST_ITEM_LENGTH + 1)], false],
  ["a list of numbers", "list", [1], false],
  ["text", "list", "a", false],
])("a %s variable takes %s: %s", (_, type, value, fits) => {
  const why = whyAValueDoesNotFit({ name: "Stage", type }, value);
  expect(why === null).toBe(fits);
  if (why !== null) expect(why).toContain('"Stage"');
  if (fits) expect(FlowchartValueSchema.safeParse(value).success).toBe(true);
});

test("a one-of takes only one of its options, and says them when it doesn't", () => {
  const variable = { name: "Template", type: "one-of" as const, options: ["A", "B", "C"] };
  expect(whyAValueDoesNotFit(variable, "B")).toBeNull();
  expect(whyAValueDoesNotFit(variable, "D")).toBe('"Template" holds one of: A, B, C.');
  expect(whyAValueDoesNotFit(variable, ["A"])).not.toBeNull();
  expect(whyAValueDoesNotFit({ ...variable, options: undefined }, "A")).not.toBeNull();
});

test("only a one-of variable has options", () => {
  expect(FlowchartVariableSchema.safeParse({ id: "template", name: "Template", type: "one-of", options: ["A", "B"] }).success).toBe(true);
  expect(FlowchartVariableSchema.safeParse({ id: "template", name: "Template", type: "one-of" }).success).toBe(true);
  const text = FlowchartVariableSchema.safeParse({ id: "email", name: "Email", type: "text", options: ["A"] });
  expect(text.error?.issues.map((issue) => issue.path)).toEqual([["options"]]);
});
