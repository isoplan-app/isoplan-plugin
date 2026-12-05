import { z } from "zod";
import { FlowchartIdSchema } from "./flowchart-ids.js";
import { ExamplesSchema, RulesSchema } from "./flowchart-step-parts.js";
import { FlowchartStepSchema, newFlowchartStep } from "./flowchart-steps.js";
import { FlowchartVariableSchema } from "./flowchart-values.js";

// A job as a flowchart (CONTEXT.md: Job, Flowchart): its own settings, its variables, its sections
// and its steps. It holds no model, no computer, no file path and no repo of its own: the computer
// is its employee's, and a repo is only an AI step's. A half-made job parses (a blank brief, a tool
// step with no tool, a variable that is gone): checkFlowchartJob names what keeps it from running.

/** The most steps a job holds. */
export const MAX_FLOWCHART_STEPS = 200;
/** The most variables a job holds. */
export const MAX_FLOWCHART_VARIABLES = 300;
/** The most sections a job holds. */
export const MAX_FLOWCHART_SECTIONS = 30;
/** The longest job name. */
export const MAX_FLOWCHART_JOB_NAME_LENGTH = 60;
/** The longest "what it does". */
export const MAX_WHAT_IT_DOES_LENGTH = 1_000;
/** The longest section title. */
export const MAX_SECTION_TITLE_LENGTH = 60;
/** Characters of a job's JSON, so a message carrying one fits the largest message. */
export const MAX_FLOWCHART_JOB_LENGTH = 400_000;

/**
 * When a job runs, as its start step's panel shows it: `every` day, weekday or week, `at` a time,
 * `on` a weekly job's day, in `timeZone` (absent: its computer's). Kept loose so a half-typed time
 * parses; the check holds it to JobScheduleSchema. `missedRunWindowMinutes`: how late a missed run
 * still runs (absent: half the gap to the next scheduled time, as for JobSchema).
 * `startsARunWhileADraftWaits` (absent: no new run starts while something of `as: "draft"` from the
 * last run still waits at a review step; a question doesn't hold one back, #421).
 */
export const FlowchartScheduleSchema = z.object({
  every: z.enum(["day", "weekday", "week"]),
  at: z.string().max(5),
  on: z.string().max(9).optional(),
  timeZone: z.string().max(100).optional(),
  missedRunWindowMinutes: z.number().int().positive().max(7 * 24 * 60).optional(),
  startsARunWhileADraftWaits: z.literal(true).optional(),
});

/** A job's limits, each absent being its computer's: minutes and tokens per run and per rolling 24 hours. */
export const FlowchartLimitsSchema = z
  .object({
    runMinutes: z.number().int().positive().max(24 * 60),
    dayMinutes: z.number().int().positive().max(24 * 60),
    runTokens: z.number().int().positive(),
    dayTokens: z.number().int().positive(),
  })
  .partial();

/** A named group of steps, which changes nothing about what a run does (CONTEXT.md: Section). */
export const FlowchartSectionSchema = z.object({
  id: FlowchartIdSchema,
  title: z.string().trim().min(1).max(MAX_SECTION_TITLE_LENGTH),
});

const settings = {
  name: z.string().trim().min(1).max(MAX_FLOWCHART_JOB_NAME_LENGTH),
  whatItDoes: z.string().trim().max(MAX_WHAT_IT_DOES_LENGTH),
  schedule: FlowchartScheduleSchema,
  /** Every AI step knows them. */
  rules: RulesSchema,
  /** Text, never a path. Every AI step knows them. */
  examples: ExamplesSchema,
  limits: FlowchartLimitsSchema.optional(),
};

/** A job's own settings: its name, what it does, its schedule, the rules and examples every AI step knows, and its limits. */
export const FlowchartJobSettingsSchema = z.object(settings);

type JobToCheck = {
  variables: { id: string }[];
  sections: { id: string }[];
  steps: z.infer<typeof FlowchartStepSchema>[];
};

/** Adds an issue at `[list, i, "id"]` for each item whose id an earlier one used. */
const eachIdOnce = (list: "steps" | "variables" | "sections", items: readonly { id: string }[], context: z.RefinementCtx) => {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    if (seen.has(item.id)) context.addIssue({ code: "custom", path: [list, i, "id"], message: `each of the job's ${list} has an id of its own` });
    seen.add(item.id);
  });
};

/** What no job, saved or not, ever holds. */
function structure(job: JobToCheck, context: z.RefinementCtx) {
  eachIdOnce("steps", job.steps, context);
  eachIdOnce("variables", job.variables, context);
  eachIdOnce("sections", job.sections, context);
  const starts = job.steps.flatMap((step, i) => (step.kind === "start" ? [i] : []));
  if (starts.length === 0) context.addIssue({ code: "custom", path: ["steps"], message: "a job has one start step" });
  for (const i of starts.slice(1)) context.addIssue({ code: "custom", path: ["steps", i, "kind"], message: "a job has one start step" });
  const stepIds = new Set(job.steps.map((step) => step.id));
  const startIds = new Set(starts.map((i) => job.steps[i]?.id));
  const sectionIds = new Set(job.sections.map((section) => section.id));
  job.steps.forEach((step, i) => {
    if (step.section !== undefined && !sectionIds.has(step.section)) context.addIssue({ code: "custom", path: ["steps", i, "section"], message: "a section of the job" });
    step.waysOut.forEach((wayOut, j) => {
      if (wayOut.to === null) return;
      if (!stepIds.has(wayOut.to)) context.addIssue({ code: "custom", path: ["steps", i, "waysOut", j, "to"], message: "a step of the job" });
      else if (startIds.has(wayOut.to)) context.addIssue({ code: "custom", path: ["steps", i, "waysOut", j, "to"], message: "no arrow goes into the start" });
    });
  });
  if (JSON.stringify(job).length > MAX_FLOWCHART_JOB_LENGTH) context.addIssue({ code: "custom", path: [], message: `at most ${MAX_FLOWCHART_JOB_LENGTH} characters of JSON` });
}

/**
 * A job as a flowchart: its settings, its `variables`, its `sections` and its `steps`, exactly one
 * of them the start. Each step, variable and section id is used once in its list; every arrow names
 * a step of the job, never the start; every step's section is one of the job's. A variable a step
 * names, and the steps a feedback step improves, may be gone: the check names them, so nothing a
 * person wrote is cleared without their seeing it.
 */
export const FlowchartJobSchema = z
  .object({
    ...settings,
    variables: z.array(FlowchartVariableSchema).max(MAX_FLOWCHART_VARIABLES),
    sections: z.array(FlowchartSectionSchema).max(MAX_FLOWCHART_SECTIONS),
    steps: z.array(FlowchartStepSchema).min(1).max(MAX_FLOWCHART_STEPS),
  })
  .superRefine(structure);

export type FlowchartSchedule = z.infer<typeof FlowchartScheduleSchema>;
export type FlowchartLimits = z.infer<typeof FlowchartLimitsSchema>;
export type FlowchartSection = z.infer<typeof FlowchartSectionSchema>;
export type FlowchartJobSettings = z.infer<typeof FlowchartJobSettingsSchema>;
export type FlowchartJob = z.infer<typeof FlowchartJobSchema>;

/** A job with only its start step: `whatItDoes` "", every weekday at 09:00, no rules, examples, variables or sections. */
export function newFlowchartJob(name: string): FlowchartJob {
  return {
    name,
    whatItDoes: "",
    schedule: { every: "weekday", at: "09:00" },
    rules: [],
    examples: [],
    variables: [],
    sections: [],
    steps: [newFlowchartStep("start", "start")],
  };
}
