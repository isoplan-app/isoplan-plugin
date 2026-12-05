import { z } from "zod";
import { FlowchartIdSchema } from "./flowchart-ids.js";
import { ExamplesSchema, RulesSchema } from "./flowchart-step-parts.js";
import { FlowchartValueSchema } from "./flowchart-values.js";

// Pieces the messages of "Employee builder" share (messages.ts). Messages carry these, so this module
// imports nothing that imports messages.ts.

/** A builder-made employee, by the id the office server made for it. */
export const EmployeeIdSchema = z.uuid();
/** One save of a builder-made employee's job, by the id the office server made at that save. */
export const EmployeeSaveIdSchema = z.uuid();

/** What a step learned (#430), kept in its employee's storage under that step's id. */
export const WhatAStepLearnedSchema = z.object({ rules: RulesSchema, examples: ExamplesSchema });

/**
 * Characters of JSON in one message of the family. A UTF-16 unit is at most 3 bytes of UTF-8, so any
 * message within it is under the office server's 4 MiB frame.
 */
export const MAX_RUN_MESSAGE_LENGTH = 1_000_000;
/** Characters of JSON in one piece of a run's record, so a `read-run-record` answer carrying one piece's lines stays within MAX_RUN_MESSAGE_LENGTH. */
export const MAX_RUN_RECORD_PIECE_LENGTH = 900_000;
/** Characters of JSON one value in a record may take: the runner cuts a longer one to fit and marks it `cut`. */
export const MAX_RUN_RECORD_VALUE_LENGTH = 4_000;

/**
 * A value as a run's record shows it: a variable's, or a tool input's by `name`. `cut`: the runner
 * cut it to fit MAX_RUN_RECORD_VALUE_LENGTH characters of JSON. `withheld`: the secret check matched
 * it, and `value` is left out.
 */
export const RunRecordValueSchema = z
  .object({
    name: z.string().min(1).max(100),
    variable: FlowchartIdSchema.optional(),
    value: FlowchartValueSchema.optional(),
    cut: z.literal(true).optional(),
    withheld: z.literal(true).optional(),
  })
  .superRefine((shown, context) => {
    if (shown.value !== undefined && JSON.stringify(shown.value).length > MAX_RUN_RECORD_VALUE_LENGTH) {
      context.addIssue({ code: "custom", path: ["value"], message: `at most ${MAX_RUN_RECORD_VALUE_LENGTH} characters of JSON: cut to fit` });
    }
    if (shown.withheld && shown.value !== undefined) context.addIssue({ code: "custom", path: ["value"], message: "a withheld value is left out" });
  });

/**
 * One stage of a job template (#420), as the office server reads it from the job template's file:
 * what must be settled, how the agent should help, and each field its answer fills (`step` absent: a
 * job setting, such as `rules`).
 */
export const JobTemplateStageSchema = z.object({
  stage: z.string().trim().min(1).max(100),
  mustSettle: z.string().trim().min(1).max(4_000),
  howToHelp: z.string().trim().min(1).max(4_000),
  fills: z.array(z.object({ step: FlowchartIdSchema.optional(), field: z.string().min(1).max(100) })).max(50),
});

export type EmployeeId = z.infer<typeof EmployeeIdSchema>;
export type EmployeeSaveId = z.infer<typeof EmployeeSaveIdSchema>;
export type WhatAStepLearned = z.infer<typeof WhatAStepLearnedSchema>;
export type RunRecordValue = z.infer<typeof RunRecordValueSchema>;
export type JobTemplateStage = z.infer<typeof JobTemplateStageSchema>;
