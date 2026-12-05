import { z } from "zod";
import { FlowchartIdSchema } from "./flowchart-ids.js";

// A flowchart job's variables (CONTEXT.md: Variable), the values they hold in a run, and the values
// a step is given.

/** What a variable holds: text, a number, yes or no, one of a list of choices, or a list of texts. */
export const FLOWCHART_VARIABLE_TYPES = ["text", "number", "yes-or-no", "one-of", "list"] as const;
/** The longest variable name. */
export const MAX_VARIABLE_NAME_LENGTH = 60;
/** The most choices a one-of variable has. */
export const MAX_VARIABLE_OPTIONS = 20;
/** The longest choice of a one-of variable. */
export const MAX_VARIABLE_OPTION_LENGTH = 100;
/** The longest text a variable holds in a run. */
export const MAX_VARIABLE_TEXT_LENGTH = 20_000;
/** The most items a list holds in a run: at its greatest about 500,000 characters, so one always fits a storage request. */
export const MAX_LIST_ITEMS = 500;
/** The longest item of a list. */
export const MAX_LIST_ITEM_LENGTH = 1_000;
/** The longest text a job fixes as a step's value. */
export const MAX_FIXED_VALUE_LENGTH = 2_000;

/** A variable of a job: its name as people read it, its type, and a one-of's choices (`options`, on a one-of only). */
export const FlowchartVariableSchema = z
  .object({
    id: FlowchartIdSchema,
    name: z.string().trim().min(1).max(MAX_VARIABLE_NAME_LENGTH),
    type: z.enum(FLOWCHART_VARIABLE_TYPES),
    options: z.array(z.string().trim().min(1).max(MAX_VARIABLE_OPTION_LENGTH)).max(MAX_VARIABLE_OPTIONS).optional(),
  })
  .refine((variable) => variable.options === undefined || variable.type === "one-of", { path: ["options"], message: "only a one-of variable has choices" });

/** What a variable holds in a run: text; a number; yes or no as a boolean; one of a list as its option's text; a list as texts. */
export const FlowchartValueSchema = z.union([
  z.string().max(MAX_VARIABLE_TEXT_LENGTH),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(MAX_LIST_ITEM_LENGTH)).max(MAX_LIST_ITEMS),
]);

/** A value a job fixes for a step, such as the 20 an if/else compares with. */
export const FlowchartFixedValueSchema = z.union([z.string().max(MAX_FIXED_VALUE_LENGTH), z.number().finite(), z.boolean()]);

/** A value a step is given: a variable's, or one fixed in the job. */
export const ValueFromSchema = z.union([z.object({ variable: FlowchartIdSchema }), z.object({ fixed: FlowchartFixedValueSchema })]);

export type FlowchartVariableType = (typeof FLOWCHART_VARIABLE_TYPES)[number];
export type FlowchartVariable = z.infer<typeof FlowchartVariableSchema>;
export type FlowchartValue = z.infer<typeof FlowchartValueSchema>;
export type FlowchartFixedValue = z.infer<typeof FlowchartFixedValueSchema>;
export type ValueFrom = z.infer<typeof ValueFromSchema>;

/**
 * Null when `value` fits `variable`'s type (a one-of: one of its options), else why not, in words.
 * Used by the runner (an AI step's outputs, an owner's change at a review step), the server (an
 * owner's change at a review step, from what waits there) and the page.
 */
export function whyAValueDoesNotFit(variable: Pick<FlowchartVariable, "name" | "type" | "options">, value: unknown): string | null {
  const name = `"${variable.name}"`;
  switch (variable.type) {
    case "text":
      if (typeof value !== "string") return `${name} holds text.`;
      if (value.length > MAX_VARIABLE_TEXT_LENGTH) return `${name} holds at most ${MAX_VARIABLE_TEXT_LENGTH.toLocaleString("en")} characters.`;
      return null;
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? null : `${name} holds a number.`;
    case "yes-or-no":
      return typeof value === "boolean" ? null : `${name} holds yes or no.`;
    case "one-of": {
      const options = variable.options ?? [];
      if (options.length === 0) return `${name} has no choices yet.`;
      return typeof value === "string" && options.includes(value) ? null : `${name} holds one of: ${options.join(", ")}.`;
    }
    case "list":
      if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return `${name} holds a list of texts.`;
      if (value.length > MAX_LIST_ITEMS) return `${name} holds at most ${MAX_LIST_ITEMS} items.`;
      if (value.some((item: string) => item.length > MAX_LIST_ITEM_LENGTH)) return `Each item of ${name} holds at most ${MAX_LIST_ITEM_LENGTH.toLocaleString("en")} characters.`;
      return null;
  }
}
