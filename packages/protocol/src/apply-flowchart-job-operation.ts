import type { z } from "zod";
import {
  FlowchartJobSchema,
  MAX_FLOWCHART_JOB_LENGTH,
  MAX_FLOWCHART_JOB_NAME_LENGTH,
  MAX_FLOWCHART_SECTIONS,
  MAX_FLOWCHART_STEPS,
  MAX_FLOWCHART_VARIABLES,
  type FlowchartJob,
  type FlowchartJobSettings,
} from "./flowchart-job.js";
import { FlowchartJobOperationSchema, type FlowchartJobOperation } from "./flowchart-job-operations.js";
import { WAY_OUT } from "./flowchart-ids.js";
import type { FlowchartWayOut } from "./flowchart-step-parts.js";
import { FlowchartStepSchema, wayOutItsKindCannotHave, withTheWaysOutOfItsKind, type FlowchartStep, type FlowchartStepInput } from "./flowchart-steps.js";

const FIXED_WAY_OUT_IDS: ReadonlySet<string> = new Set(Object.values(WAY_OUT));

// The one function that applies a change to a flowchart job. The office server applies each person's
// changes with it (#453); the page may use it to show a change before the server answers. It puts a
// step's ways out right for its kind, then parses, and refuses in words what still doesn't fit, so an
// agent learns what to send instead.

type Applied = { ok: true; job: FlowchartJob; changed: string[] } | { ok: false; says: string };
type Refused = { ok: false; says: string };
type Changed = { ok: true; job: FlowchartJob; changed: string[] };

const NO_SUCH_STEP = "The job has no step with that id.";
const NO_SUCH_WAY_OUT = "That step has no way out with that id.";
const NO_SUCH_VARIABLE = "The job has no variable with that id.";
const NO_SUCH_SECTION = "The job has no section with that id.";
const INTO_THE_START = "An arrow can't go into the start.";

const refused = (says: string): Refused => ({ ok: false, says });

/** Where an issue is and what it says, as `<path>: <message>`. */
const where = (issue: z.core.$ZodIssue, from = 0) => {
  const path = issue.path.slice(from).join(".");
  return path === "" ? issue.message : `${path}: ${issue.message}`;
};

/** The words that start a refusal of each setting. */
const SETTING_DOES_NOT_FIT: Record<keyof FlowchartJobSettings, string> = {
  name: "The job's name doesn't fit",
  whatItDoes: `The job's "what it does" doesn't fit`,
  schedule: "The job's schedule doesn't fit",
  rules: "The job's rules don't fit",
  examples: "The job's examples don't fit",
  limits: "The job's limits don't fit",
};

function settingDoesNotFit(issue: z.core.$ZodIssue): string {
  const setting = issue.path[1] as keyof FlowchartJobSettings;
  if (setting === "name" && issue.code === "too_small") return "The job needs a name.";
  if (setting === "name" && issue.code === "too_big") return `The job's name is at most ${MAX_FLOWCHART_JOB_NAME_LENGTH} characters.`;
  const start = SETTING_DOES_NOT_FIT[setting] ?? "The job's settings don't fit";
  return `${start}: ${where(issue, 2)}.`;
}

/** Why an operation that doesn't parse is refused, in words. */
function operationDoesNotFit(job: FlowchartJob, operation: unknown, issue: z.core.$ZodIssue): string {
  const sent = (typeof operation === "object" && operation !== null ? operation : {}) as { op?: unknown; step?: unknown };
  switch (sent.op) {
    case "add-step":
      if (issue.path[0] === "step") return `That step doesn't fit: ${where(issue, 1)}.`;
      break;
    case "change-step": {
      const id = typeof sent.step === "object" && sent.step !== null ? (sent.step as { id?: unknown }).id : undefined;
      const title = job.steps.find((step) => step.id === id)?.title;
      if (issue.path[0] === "step" && title !== undefined) return `That change doesn't fit "${title}": ${where(issue, 1)}.`;
      break;
    }
    case "add-variable":
    case "change-variable":
      if (issue.path[0] === "variable") return `That variable doesn't fit: ${where(issue, 1)}.`;
      break;
    case "add-section":
      if (issue.path[0] === "section") return `That section doesn't fit: ${where(issue, 1)}.`;
      break;
    case "change-job-settings":
      if (issue.path[0] === "settings" && issue.path.length > 1) return settingDoesNotFit(issue);
      break;
  }
  return `That change doesn't fit: ${where(issue)}.`;
}

/**
 * The step as the job will hold it: its kind's ways out put right, parsed, with every arrow to a step
 * of the job (`stepIds`, the step's own included) other than the start, and its section one of the job's.
 */
function placed(job: FlowchartJob, input: FlowchartStepInput, stepIds: ReadonlySet<string>, doesNotFit: (where: string) => string): { ok: true; step: FlowchartStep } | Refused {
  const parsed = FlowchartStepSchema.safeParse(withTheWaysOutOfItsKind(input));
  if (!parsed.success) return refused(doesNotFit(where(parsed.error.issues[0]!)));
  const step = parsed.data;
  const start = job.steps.find((each) => each.kind === "start")?.id;
  for (const wayOut of step.waysOut) {
    if (wayOut.to === null) continue;
    if (!stepIds.has(wayOut.to)) return refused(doesNotFit(`waysOut.${wayOut.id}.to: no step of the job has that id`));
    if (wayOut.to === start) return refused(INTO_THE_START);
  }
  if (step.section !== undefined && !job.sections.some((section) => section.id === step.section)) return refused(NO_SUCH_SECTION);
  return { ok: true, step };
}

/**
 * The ways out a change-step sent, with each fixed way out it leaves out, other than `failed`, keeping
 * the arrow the step has now; with none sent, the step's own. Leaving out `failed` turns failing off.
 */
function withTheFixedArrowsLeftOut(sent: FlowchartWayOut[] | undefined, now: FlowchartStep): FlowchartWayOut[] {
  if (sent === undefined) return now.waysOut;
  const kept = now.waysOut.filter((wayOut) => FIXED_WAY_OUT_IDS.has(wayOut.id) && wayOut.id !== WAY_OUT.failed && !sent.some((each) => each.id === wayOut.id));
  return [...sent, ...kept];
}

/** `step` with its way out `wayOut` going `to`. */
const withArrow = (step: FlowchartStep, wayOut: string, to: string | null): FlowchartStep => ({
  ...step,
  waysOut: step.waysOut.map((each) => (each.id === wayOut ? { ...each, to } : each)),
});

/** The job with `step` replaced by `change(step)`. */
const withStep = (job: FlowchartJob, id: string, change: (step: FlowchartStep) => FlowchartStep): FlowchartJob => ({
  ...job,
  steps: job.steps.map((step) => (step.id === id ? change(step) : step)),
});

/** The way out `wayOut` of the job's step `stepId`, or why there is none. */
function findWayOut(job: FlowchartJob, stepId: string, wayOut: string): Refused | null {
  const step = job.steps.find((each) => each.id === stepId);
  if (step === undefined) return refused(NO_SUCH_STEP);
  if (!step.waysOut.some((each) => each.id === wayOut)) return refused(NO_SUCH_WAY_OUT);
  return null;
}

function apply(job: FlowchartJob, operation: FlowchartJobOperation): Changed | Refused {
  const stepIds = new Set(job.steps.map((step) => step.id));
  switch (operation.op) {
    case "add-step": {
      const { step: input, from } = operation;
      if (stepIds.has(input.id)) return refused("The job already has a step with that id.");
      if (input.kind === "start") return refused("A job has one start.");
      if (job.steps.length >= MAX_FLOWCHART_STEPS) return refused(`A job holds at most ${MAX_FLOWCHART_STEPS} steps.`);
      if (from !== undefined) {
        const missing = findWayOut(job, from.step, from.wayOut);
        if (missing !== null) return missing;
      }
      const doesNotFit = (at: string) => `That step doesn't fit: ${at}.`;
      const cannotHave = wayOutItsKindCannotHave(input);
      if (cannotHave !== null) return refused(doesNotFit(cannotHave));
      const result = placed(job, input, new Set([...stepIds, input.id]), doesNotFit);
      if (!result.ok) return result;
      const withIt = { ...job, steps: [...job.steps, result.step] };
      if (from === undefined) return { ok: true, job: withIt, changed: [input.id] };
      return { ok: true, job: withStep(withIt, from.step, (step) => withArrow(step, from.wayOut, input.id)), changed: [input.id, from.step] };
    }
    case "change-step": {
      const input = operation.step;
      const now = job.steps.find((step) => step.id === input.id);
      if (now === undefined) return refused(NO_SUCH_STEP);
      if ((now.kind === "start") !== (input.kind === "start")) return refused("The start stays the start.");
      const doesNotFit = (at: string) => `That change doesn't fit "${now.title}": ${at}.`;
      const cannotHave = wayOutItsKindCannotHave(input);
      if (cannotHave !== null) return refused(doesNotFit(cannotHave));
      const result = placed(job, { ...input, waysOut: withTheFixedArrowsLeftOut(input.waysOut, now) }, stepIds, doesNotFit);
      if (!result.ok) return result;
      return { ok: true, job: withStep(job, input.id, () => result.step), changed: [input.id] };
    }
    case "remove-step": {
      const gone = job.steps.find((step) => step.id === operation.step);
      if (gone === undefined) return refused(NO_SUCH_STEP);
      if (gone.kind === "start") return refused("The start can't be removed.");
      const changed: string[] = [];
      const steps = job.steps
        .filter((step) => step.id !== gone.id)
        .map((step) => {
          const into = step.waysOut.filter((wayOut) => wayOut.to === gone.id);
          if (into.length === 0) return step;
          changed.push(step.id);
          return into.reduce((each, wayOut) => withArrow(each, wayOut.id, null), step);
        });
      return { ok: true, job: { ...job, steps }, changed };
    }
    case "join-way-out": {
      const missing = findWayOut(job, operation.step, operation.wayOut);
      if (missing !== null) return missing;
      if (!stepIds.has(operation.to)) return refused(NO_SUCH_STEP);
      if (job.steps.some((step) => step.id === operation.to && step.kind === "start")) return refused(INTO_THE_START);
      return { ok: true, job: withStep(job, operation.step, (step) => withArrow(step, operation.wayOut, operation.to)), changed: [operation.step] };
    }
    case "unjoin-way-out": {
      const missing = findWayOut(job, operation.step, operation.wayOut);
      if (missing !== null) return missing;
      return { ok: true, job: withStep(job, operation.step, (step) => withArrow(step, operation.wayOut, null)), changed: [operation.step] };
    }
    case "add-variable": {
      if (job.variables.some((variable) => variable.id === operation.variable.id)) return refused("The job already has a variable with that id.");
      if (job.variables.length >= MAX_FLOWCHART_VARIABLES) return refused(`A job holds at most ${MAX_FLOWCHART_VARIABLES} variables.`);
      return { ok: true, job: { ...job, variables: [...job.variables, operation.variable] }, changed: [] };
    }
    case "change-variable": {
      const { variable } = operation;
      if (!job.variables.some((each) => each.id === variable.id)) return refused(NO_SUCH_VARIABLE);
      return { ok: true, job: { ...job, variables: job.variables.map((each) => (each.id === variable.id ? variable : each)) }, changed: [] };
    }
    case "remove-variable": {
      if (!job.variables.some((each) => each.id === operation.variable)) return refused(NO_SUCH_VARIABLE);
      return { ok: true, job: { ...job, variables: job.variables.filter((each) => each.id !== operation.variable) }, changed: [] };
    }
    case "add-section": {
      if (job.sections.some((section) => section.id === operation.section.id)) return refused("The job already has a section with that id.");
      if (job.sections.length >= MAX_FLOWCHART_SECTIONS) return refused(`A job holds at most ${MAX_FLOWCHART_SECTIONS} sections.`);
      return { ok: true, job: { ...job, sections: [...job.sections, operation.section] }, changed: [] };
    }
    case "rename-section": {
      if (!job.sections.some((section) => section.id === operation.section)) return refused(NO_SUCH_SECTION);
      const sections = job.sections.map((section) => (section.id === operation.section ? { ...section, title: operation.title } : section));
      return { ok: true, job: { ...job, sections }, changed: [] };
    }
    case "remove-section": {
      if (!job.sections.some((section) => section.id === operation.section)) return refused(NO_SUCH_SECTION);
      const changed: string[] = [];
      const steps = job.steps.map((step) => {
        if (step.section !== operation.section) return step;
        changed.push(step.id);
        const { section: _, ...inNoSection } = step;
        return inNoSection as FlowchartStep;
      });
      return { ok: true, job: { ...job, sections: job.sections.filter((section) => section.id !== operation.section), steps }, changed };
    }
    case "change-job-settings":
      return { ok: true, job: { ...job, ...operation.settings }, changed: [] };
  }
}

/**
 * Applies one operation to `job`. Pure: never changes `job`, and every job it returns parses with
 * FlowchartJobSchema. An operation that doesn't parse, or that the job can't take, is refused in
 * words (`says`). `changed`: the steps it added or changed, for an agent's marks.
 */
export function applyFlowchartJobOperation(job: FlowchartJob, operation: FlowchartJobOperation): Applied {
  const sent = FlowchartJobOperationSchema.safeParse(operation);
  if (!sent.success) return refused(operationDoesNotFit(job, operation, sent.error.issues[0]!));
  const result = apply(job, sent.data);
  if (!result.ok) return result;
  if (JSON.stringify(result.job).length > MAX_FLOWCHART_JOB_LENGTH) return refused("The job would be too long.");
  const parsed = FlowchartJobSchema.safeParse(result.job);
  if (!parsed.success) return refused(`That change doesn't fit the job: ${where(parsed.error.issues[0]!)}.`);
  return { ok: true, job: parsed.data, changed: result.changed };
}
