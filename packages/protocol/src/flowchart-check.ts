import type { ConnectedTool } from "./connected-tool.js";
import { checkContext } from "./flowchart-check-context.js";
import { jobProblems } from "./flowchart-check-job.js";
import { stepFieldProblems } from "./flowchart-check-steps.js";
import { stepVariableProblems } from "./flowchart-check-variables.js";
import type { FlowchartJob } from "./flowchart-job.js";
import { MAX_FLOWCHART_JOB_PROBLEMS, type FlowchartJobProblem } from "./flowchart-job-problem.js";
import { AiStepSchema, ToolStepInputSchema, ToolStepSchema } from "./flowchart-steps-ai-and-tool.js";
import { CounterStepSchema, ForEachStepSchema, IfElseStepSchema, StartStepSchema, SwitchStepSchema } from "./flowchart-steps-logic.js";
import { FeedbackStepSchema, ReviewStepSchema } from "./flowchart-steps-review-and-feedback.js";
import { GetStepSchema, RemoveStepSchema, SetStepSchema } from "./flowchart-steps-storage.js";
import type { FlowchartStep, FlowchartStepKind } from "./flowchart-steps.js";

// The one check of a flowchart job (CONTEXT.md: Flowchart): whether it can run, never what it does.
// The page, the office server at Save, the agent's tools, and the runner before it writes a job file
// or starts a trial run all call it, so all give the same words.

/** Each kind's fields, in the order its schema lists them. */
const FIELDS = Object.fromEntries(
  [StartStepSchema, AiStepSchema, ToolStepSchema, ReviewStepSchema, IfElseStepSchema, SwitchStepSchema, ForEachStepSchema, CounterStepSchema, FeedbackStepSchema, GetStepSchema, SetStepSchema, RemoveStepSchema].map(
    (schema) => [schema.shape.kind.value, Object.keys(schema.shape)],
  ),
) as Record<FlowchartStepKind, string[]>;
const TOOL_INPUT_FIELDS = Object.keys(ToolStepInputSchema.shape);

/** Where `field` sits in `step`: its field, then a list's place or a way out's, then a tool input's own field. */
function placeOf(step: FlowchartStep, field: string): number[] {
  const [top = "", item, inner] = field.split(".");
  const itemPlace = item === undefined ? -1 : /^\d+$/.test(item) ? Number(item) : step.waysOut.findIndex((wayOut) => wayOut.id === item);
  return [FIELDS[step.kind].indexOf(top), itemPlace, inner === undefined ? -1 : TOOL_INPUT_FIELDS.indexOf(inner)];
}

const earlierPlace = (a: number[], b: number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
};

/** `problems` in `step`'s fields' order; those at one place keep the order they came in. */
const inFieldOrder = (step: FlowchartStep, problems: FlowchartJobProblem[]) =>
  problems
    .map((problem) => ({ problem, place: placeOf(step, problem.field ?? "") }))
    .sort((a, b) => earlierPlace(a.place, b.place))
    .map(({ problem }) => problem);

/**
 * Each thing that keeps `job` from running, in words that name the step by its title; [] means it
 * can run. With `toolsOnTheComputer`, a tool that isn't connected there is one. In a fixed order:
 * the job's own problems first, then each step a run can reach, in the job's order, each in its
 * fields' order. A step no arrow reaches is never checked: it doesn't stop a run. Pure,
 * deterministic, and never throws for a job that parses.
 */
export function checkFlowchartJob(job: FlowchartJob, toolsOnTheComputer?: readonly ConnectedTool[]): FlowchartJobProblem[] {
  const context = checkContext(job, toolsOnTheComputer);
  const problems = jobProblems(context);
  for (const step of job.steps) {
    if (!context.reachable.has(step.id)) continue;
    problems.push(...inFieldOrder(step, [...stepFieldProblems(context, step), ...stepVariableProblems(context, step)]));
  }
  return problems.slice(0, MAX_FLOWCHART_JOB_PROBLEMS);
}
