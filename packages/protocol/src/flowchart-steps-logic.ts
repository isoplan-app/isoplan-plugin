import { z } from "zod";
import { FlowchartIdSchema } from "./flowchart-ids.js";
import { everyStepHolds } from "./flowchart-step-parts.js";
import { ValueFromSchema } from "./flowchart-values.js";

// The start, and the logic steps that work only on the run's variables (CONTEXT.md: Logic step,
// Counter, If/else, Switch, For each). One that can't work, such as an if/else on a variable that
// was never set, ends its path and is reported.

/** How an if/else tests its variable. */
export const IF_ELSE_TESTS = ["is", "is-not", "is-more-than", "is-less-than", "is-at-most", "is-at-least", "is-empty"] as const;

/** Where a run starts. Its panel shows the job's `schedule`. A job has exactly one, and no arrow goes into it. */
export const StartStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("start"),
});

/**
 * Takes `true` when `variable test with` holds, and `else` otherwise. `is-empty` needs no `with`. A
 * yes-or-no is tested against a fixed `true` or `false`.
 */
export const IfElseStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("if-else"),
  variable: FlowchartIdSchema.optional(),
  test: z.enum(IF_ELSE_TESTS),
  with: ValueFromSchema.optional(),
});

/**
 * Takes the first of its own ways out whose `label` equals `variable`'s value as text (a yes or no
 * as `yes` or `no`), else `otherwise`. Its labels are data: the page edits them as the values matched.
 */
export const SwitchStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("switch"),
  variable: FlowchartIdSchema.optional(),
});

/**
 * Gives `each` one of `list` at a time, in the list's order, by its `each` way out. That one is over
 * when its path ends, waits at a review step, or comes back to this for each; it then gives the
 * next. When the list is done, it goes on by `done`. A path given one leaves it early when it
 * reaches the step its `done` arrow leads to: it then gives no more and doesn't take `done` again,
 * and the path goes on from that step. A path inside nested for eaches that reaches an outer one's
 * `done` step leaves it and every for each it entered inside it. A path that waits keeps its place
 * in each for each it is in, and carries on from its answer.
 *
 * A run holds one set of variables, and each one given carries on with them, so a counter counts
 * across the list. A path that waits at a review step keeps a copy of the variables as they were
 * then: it carries on from its answer with that copy and the answer's changes, and what it sets after
 * that is its own, not the run's.
 */
export const ForEachStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("for-each"),
  list: FlowchartIdSchema.optional(),
  each: FlowchartIdSchema.optional(),
});

/** Adds one to `counts`, which is 0 when a run starts. */
export const CounterStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("counter"),
  counts: FlowchartIdSchema.optional(),
});

export type IfElseTest = (typeof IF_ELSE_TESTS)[number];
export type StartStep = z.infer<typeof StartStepSchema>;
export type IfElseStep = z.infer<typeof IfElseStepSchema>;
export type SwitchStep = z.infer<typeof SwitchStepSchema>;
export type ForEachStep = z.infer<typeof ForEachStepSchema>;
export type CounterStep = z.infer<typeof CounterStepSchema>;
