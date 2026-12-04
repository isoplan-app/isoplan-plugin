import { z } from "zod";

// The ids inside a flowchart job (CONTEXT.md: Flowchart): its steps', their ways out', its
// variables' and its sections'.

/** A step's, way out's, variable's or section's id: made once by whoever adds it, never changed, never reused. */
export const FlowchartIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "lowercase letters, digits and dashes, at most 63");

const LowercaseUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isLowercaseUuid = (id: string) => LowercaseUuid.test(id);

/**
 * The id of a step, variable or section an operation adds: a lowercase UUID, so no removed one's id
 * comes back. Readable ids (`write-the-email`) appear only in job template files.
 */
export const NewFlowchartIdSchema = FlowchartIdSchema.refine(isLowercaseUuid, "a lowercase UUID");

/** The way-out ids a kind of step fixes. */
export const WAY_OUT = {
  next: "next",
  failed: "failed",
  true: "true",
  else: "else",
  each: "each",
  done: "done",
  otherwise: "otherwise",
  noAnswer: "no-answer",
} as const;

export type FlowchartId = z.infer<typeof FlowchartIdSchema>;
