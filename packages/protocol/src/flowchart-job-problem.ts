import { z } from "zod";
import { FlowchartIdSchema } from "./flowchart-ids.js";

// One thing that keeps a flowchart job from running, as checkFlowchartJob names it. Messages carry
// these, so this module imports nothing that imports messages.ts.

/** The most problems the check gives for one job. */
export const MAX_FLOWCHART_JOB_PROBLEMS = 500;
/** The longest problem, in words. */
export const MAX_FLOWCHART_JOB_PROBLEM_LENGTH = 500;
/** The longest field a problem names. */
export const MAX_FLOWCHART_JOB_PROBLEM_FIELD_LENGTH = 100;

/**
 * One thing that keeps a job from running, in words that name the step by its title. `step`: the
 * step it is on, absent for the job's own. `field`: a dotted path from the step, or from the job when
 * there is no step (`brief`, `tools.1`, `inputs.0.from`, `with`, `waysOut.reject`, `schedule.at`,
 * `variables.template.options`).
 */
export const FlowchartJobProblemSchema = z.object({
  says: z.string().min(1).max(MAX_FLOWCHART_JOB_PROBLEM_LENGTH),
  step: FlowchartIdSchema.optional(),
  field: z.string().min(1).max(MAX_FLOWCHART_JOB_PROBLEM_FIELD_LENGTH).optional(),
});

export type FlowchartJobProblem = z.infer<typeof FlowchartJobProblemSchema>;
