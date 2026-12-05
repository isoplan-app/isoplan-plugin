import { z } from "zod";
import { FlowchartIdSchema } from "./flowchart-ids.js";

// What every step of a flowchart job holds, and the pieces several kinds share.

/** The longest step title. */
export const MAX_STEP_TITLE_LENGTH = 120;
/** The most ways out a step has: a switch's or review step's 20 of its own, and its fixed last one. */
export const MAX_WAYS_OUT = 21;
/** The longest way out label. */
export const MAX_WAY_OUT_LABEL_LENGTH = 100;
/** The most variables a step lists in any one of its fields. */
export const MAX_STEP_VARIABLES = 30;
/** The most times an AI, tool or feedback step is tried before it fails. */
export const MAX_STEP_TRIES = 5;
/** The most rules a job, a step or what a step learned holds. */
export const MAX_FLOWCHART_RULES = 50;
/** The longest rule. */
export const MAX_FLOWCHART_RULE_LENGTH = 1_000;
/** The most examples a job, a step or what a step learned holds. */
export const MAX_FLOWCHART_EXAMPLES = 20;
/** The longest example: text, never a path. */
export const MAX_FLOWCHART_EXAMPLE_LENGTH = 4_000;

/** One way out of a step. `to` null: no arrow, so a path that takes this way out ends there. */
export const FlowchartWayOutSchema = z.object({
  id: FlowchartIdSchema,
  label: z.string().max(MAX_WAY_OUT_LABEL_LENGTH),
  to: FlowchartIdSchema.nullable(),
});

/** What every step holds: its id, its title as people read it, its section, and its ways out. A step keeps no place: the page lays the flowchart out. */
export const everyStepHolds = {
  id: FlowchartIdSchema,
  title: z.string().trim().min(1).max(MAX_STEP_TITLE_LENGTH),
  section: FlowchartIdSchema.optional(),
  waysOut: z.array(FlowchartWayOutSchema).max(MAX_WAYS_OUT),
};

export const RulesSchema = z.array(z.string().trim().min(1).max(MAX_FLOWCHART_RULE_LENGTH)).max(MAX_FLOWCHART_RULES);
export const ExamplesSchema = z.array(z.string().trim().min(1).max(MAX_FLOWCHART_EXAMPLE_LENGTH)).max(MAX_FLOWCHART_EXAMPLES);

/** How many times an AI, tool or feedback step is tried before it fails. */
export const StepTriesSchema = z.number().int().min(1).max(MAX_STEP_TRIES);

/** A list of the job's variables, as a step's field names them. */
export const StepVariablesSchema = z.array(FlowchartIdSchema).max(MAX_STEP_VARIABLES);

export type FlowchartWayOut = z.infer<typeof FlowchartWayOutSchema>;
