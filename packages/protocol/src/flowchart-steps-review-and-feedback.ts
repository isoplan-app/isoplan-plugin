import { z } from "zod";
import { FlowchartIdSchema } from "./flowchart-ids.js";
import { everyStepHolds, StepTriesSchema, StepVariablesSchema } from "./flowchart-step-parts.js";

// The steps where a job waits for its owner, and learns from them (CONTEXT.md: Review step,
// Feedback step).

/** The most answers of a review step that ask for a correction. */
export const MAX_ANSWERS_ASKING_FOR_A_CORRECTION = 20;
/** The most AI steps a feedback step improves. */
export const MAX_STEPS_A_FEEDBACK_STEP_IMPROVES = 20;
/** The longest a review step waits: 30 days. */
export const MAX_REVIEW_WAITS_FOR_HOURS = 720;

/**
 * A step where a job waits for its owner, with the run's variables: `as` a draft or a question; it
 * shows them `shows`, and lets them change `canChange`, each of which takes what they changed (so a
 * review step gives the variables it lets them change, and may show one not set yet). They answer
 * with one of its own ways out; `givesTheAnswer` is the label of the answer taken;
 * `givesWhatWasChanged` is text naming each changed variable as it was and as it is ("" when nothing
 * changed); `givesTheCorrection` is the correction given on an answer in `correctionOn`. It waits
 * `waitsForHours` (absent: its computer's `reviewWaitsForHours`), and when that passes with no
 * answer it takes `no-answer`, which every review step has.
 */
export const ReviewStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("review"),
  as: z.enum(["draft", "question"]),
  shows: StepVariablesSchema,
  canChange: StepVariablesSchema,
  correctionOn: z.array(FlowchartIdSchema).max(MAX_ANSWERS_ASKING_FOR_A_CORRECTION),
  waitsForHours: z.number().int().min(1).max(MAX_REVIEW_WAITS_FOR_HOURS).optional(),
  givesTheAnswer: FlowchartIdSchema.optional(),
  givesWhatWasChanged: FlowchartIdSchema.optional(),
  givesTheCorrection: FlowchartIdSchema.optional(),
});

/**
 * A step that works `correction`, with the values of `whatWasCorrected`, into what each AI step in
 * `improves` learned, with AI on its owner's computer. It is tried `tries` times (absent: its
 * computer's `stepTries`), and fails as a get, set or remove does too: by its `failed` way out if it
 * has one, giving why in `givesWhyItFailed`, else that path ends.
 */
export const FeedbackStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("feedback"),
  correction: FlowchartIdSchema.optional(),
  whatWasCorrected: StepVariablesSchema,
  improves: z.array(FlowchartIdSchema).max(MAX_STEPS_A_FEEDBACK_STEP_IMPROVES),
  tries: StepTriesSchema.optional(),
  givesWhyItFailed: FlowchartIdSchema.optional(),
});

export type ReviewStep = z.infer<typeof ReviewStepSchema>;
export type FeedbackStep = z.infer<typeof FeedbackStepSchema>;
