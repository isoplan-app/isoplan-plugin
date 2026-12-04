import { z } from "zod";
import { FlowchartIdSchema, NewFlowchartIdSchema } from "./flowchart-ids.js";
import { FlowchartJobSettingsSchema, FlowchartSectionSchema } from "./flowchart-job.js";
import { FlowchartStepInputSchema } from "./flowchart-steps.js";
import { FlowchartVariableSchema } from "./flowchart-values.js";

// The closed list of changes to a flowchart job: what the page and the builder's agent send, and what
// applyFlowchartJobOperation applies to one person's unsaved changes. A step is carried without its
// kind's ways-out rule, `waysOut` optional, so an agent never writes a kind's fixed ways out: the
// applier puts them right. Every step, variable and section an operation adds has a fresh lowercase
// UUID, so nothing new takes a removed one's id and inherits what it learned or its runs.

const isNew = (item: { id: string }) => NewFlowchartIdSchema.safeParse(item.id).success;
const aNewId = { path: ["id"], message: "a lowercase UUID" };

export const FlowchartJobOperationSchema = z.discriminatedUnion("op", [
  /**
   * Adds the step with its kind's ways out. A way out its kind can't have is refused: a switch's and a
   * review step's own take no fixed way out's id. With `from`, joins that way out to it, replacing its arrow.
   */
  z.object({
    op: z.literal("add-step"),
    step: FlowchartStepInputSchema.refine(isNew, aNewId),
    from: z.object({ step: FlowchartIdSchema, wayOut: FlowchartIdSchema }).optional(),
  }),
  /**
   * Replaces the step with the same id whole, its `to`s included, with its kind's ways out. With no
   * `waysOut`, the step keeps the ones it has. A fixed way out `waysOut` leaves out keeps its arrow,
   * except `failed`, whose absence turns failing off; one its kind can't have is refused, as in
   * add-step. It may change kind, except to or from the start.
   */
  z.object({ op: z.literal("change-step"), step: FlowchartStepInputSchema }),
  /** Removes the step and clears every arrow into it. A feedback step's `improves` keeps its id, for the check to name. */
  z.object({ op: z.literal("remove-step"), step: FlowchartIdSchema }),
  z.object({ op: z.literal("join-way-out"), step: FlowchartIdSchema, wayOut: FlowchartIdSchema, to: FlowchartIdSchema }),
  z.object({ op: z.literal("unjoin-way-out"), step: FlowchartIdSchema, wayOut: FlowchartIdSchema }),
  z.object({ op: z.literal("add-variable"), variable: FlowchartVariableSchema.refine(isNew, aNewId) }),
  /** Replaces the variable with the same id: its name, type or a one-of's options. */
  z.object({ op: z.literal("change-variable"), variable: FlowchartVariableSchema }),
  /** Removes the variable. Steps that name it keep its id, for the check to name. */
  z.object({ op: z.literal("remove-variable"), variable: FlowchartIdSchema }),
  z.object({ op: z.literal("add-section"), section: FlowchartSectionSchema.refine(isNew, aNewId) }),
  z.object({ op: z.literal("rename-section"), section: FlowchartIdSchema, title: FlowchartSectionSchema.shape.title }),
  /** Removes the section. Its steps stay, in no section. */
  z.object({ op: z.literal("remove-section"), section: FlowchartIdSchema }),
  /** Each setting given replaces that setting whole. */
  z.object({ op: z.literal("change-job-settings"), settings: FlowchartJobSettingsSchema.partial() }),
]);

/** An operation, and the rev of the person's unsaved changes it was made on. */
export const FlowchartJobChangeSchema = z.object({ rev: z.number().int().nonnegative(), operation: FlowchartJobOperationSchema });

export type FlowchartJobOperation = z.infer<typeof FlowchartJobOperationSchema>;
export type FlowchartJobChange = z.infer<typeof FlowchartJobChangeSchema>;
