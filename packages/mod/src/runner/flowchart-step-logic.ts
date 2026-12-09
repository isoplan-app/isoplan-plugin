// The start and the logic steps that work only on a path's variables, with no model (CONTEXT.md:
// Logic step), as the protocol gives their meaning (flowchart-steps-logic.ts):
// - The start gives every counter's variable 0: a counter's count is 0 when a run starts.
// - A counter adds one to its variable.
// - An if/else takes `true` when `variable test with` holds, else `else`. Equal is the same number,
//   or the same text, a yes or no being `yes` or `no`.
// - A switch takes the first of its own ways out whose label is the variable's value as text, else
//   `otherwise`.
// A step that can't work, such as an if/else on a variable no step has set on this path, fails in
// words: it has no way out for failing, so its path ends and the record says why.

import { WAY_OUT, type CounterStep, type FlowchartJob, type FlowchartValue, type IfElseStep, type StartStep, type SwitchStep } from "@isoplan/protocol";
import type { StepContext, StepHandlers, StepResult } from "./flowchart-step-handlers.js";

/** A value as text: a yes or no as `yes` or `no`. */
export const valueAsText = (v: Exclude<FlowchartValue, string[]>) => (typeof v === "boolean" ? (v ? "yes" : "no") : String(v));

const nameOf = (job: FlowchartJob, variable: string) => `"${job.variables.find((v) => v.id === variable)?.name ?? variable}"`;
const notSet = (c: StepContext, variable: string): StepResult => ({ failed: `"${c.step.title}" can't use ${nameOf(c.job, variable)}: no step has set it on this path.` });

function start(c: StepContext<StartStep>): StepResult {
  const counts = c.job.steps.flatMap((s) => (s.kind === "counter" && s.counts !== undefined ? [s.counts] : []));
  return { wayOut: WAY_OUT.next, sets: Object.fromEntries(counts.map((v) => [v, 0])) };
}

function counter(c: StepContext<CounterStep>): StepResult {
  const { counts, title } = c.step;
  if (counts === undefined) return { failed: `"${title}" has no variable to count in.` };
  const n = c.variables[counts];
  if (typeof n !== "number") return { failed: `"${title}" counts in ${nameOf(c.job, counts)}, which doesn't hold a number.` };
  return { wayOut: WAY_OUT.next, sets: { [counts]: n + 1 } };
}

const same = (a: Exclude<FlowchartValue, string[]>, b: Exclude<FlowchartValue, string[]>) => (typeof a === "number" && typeof b === "number" ? a === b : valueAsText(a) === valueAsText(b));

function ifElse(c: StepContext<IfElseStep>): StepResult {
  const { step, variables } = c;
  const T = `"${step.title}"`;
  if (step.variable === undefined) return { failed: `${T} has no variable to test.` };
  const value = variables[step.variable];
  if (value === undefined) return notSet(c, step.variable);
  const took = (holds: boolean): StepResult => ({ wayOut: holds ? WAY_OUT.true : WAY_OUT.else });
  if (step.test === "is-empty") return took(typeof value === "string" || Array.isArray(value) ? value.length === 0 : false);
  if (step.with === undefined) return { failed: `${T} has nothing to test ${nameOf(c.job, step.variable)} against.` };
  const w = step.with;
  const against = "fixed" in w ? w.fixed : variables[w.variable];
  if (against === undefined) return notSet(c, (w as { variable: string }).variable);
  if (Array.isArray(value) || Array.isArray(against)) return { failed: `${T} can only test whether a list is empty.` };
  if (step.test === "is") return took(same(value, against));
  if (step.test === "is-not") return took(!same(value, against));
  if (typeof value !== "number") return { failed: `${T} compares ${nameOf(c.job, step.variable)} as a number, but it isn't one.` };
  if (typeof against !== "number") return { failed: `${T} compares ${"fixed" in w ? `"${valueAsText(against)}"` : nameOf(c.job, w.variable)} as a number, but it isn't one.` };
  const holds = { "is-more-than": value > against, "is-less-than": value < against, "is-at-most": value <= against, "is-at-least": value >= against }[step.test];
  return took(holds);
}

function switchStep(c: StepContext<SwitchStep>): StepResult {
  const { step, variables } = c;
  if (step.variable === undefined) return { failed: `"${step.title}" has no variable to match.` };
  const value = variables[step.variable];
  if (value === undefined) return notSet(c, step.variable);
  if (Array.isArray(value)) return { failed: `"${step.title}" can't match ${nameOf(c.job, step.variable)}, which is a list.` };
  const text = valueAsText(value);
  return { wayOut: step.waysOut.find((w) => w.id !== WAY_OUT.otherwise && w.label === text)?.id ?? WAY_OUT.otherwise };
}

export const LOGIC_STEP_HANDLERS: StepHandlers = { start, counter, "if-else": ifElse, switch: switchStep };
