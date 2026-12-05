import { z } from "zod";
import { ProjectSchema } from "./facts.js";
import { FlowchartIdSchema } from "./flowchart-ids.js";
import { everyStepHolds, ExamplesSchema, MAX_STEP_VARIABLES, RulesSchema, StepTriesSchema, StepVariablesSchema } from "./flowchart-step-parts.js";
import { ValueFromSchema } from "./flowchart-values.js";

// The steps that call AI or a tool (CONTEXT.md: AI step, Tool step).

/** What an AI or tool step does in a trial run (#423): do it, or only show what it would do. */
export const IN_A_TRIAL_RUN = ["do-it", "only-show"] as const;
/** The longest brief of an AI step. */
export const MAX_STEP_BRIEF_LENGTH = 8_000;
/** The most tools an AI step lists. */
export const MAX_STEP_TOOLS = 50;
/** The longest tool name a step holds, as Claude Code names it. */
export const MAX_STEP_TOOL_NAME_LENGTH = 200;
/** The most experts an AI step may ask. */
export const MAX_STEP_EXPERTS = 20;
/** The longest expert key an AI step names. */
export const MAX_STEP_EXPERT_KEY_LENGTH = 63;
/** The longest name of a tool step's input. */
export const MAX_TOOL_INPUT_NAME_LENGTH = 100;
/**
 * Claude Code's built-in tools that run commands or write files. An AI step never lists them: it
 * gets them only by its `runsCommandsAndWritesFiles` setting.
 */
export const TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES = ["Bash", "PowerShell", "Write", "Edit", "NotebookEdit"] as const;

/**
 * An AI step's repo: one with a remote, never a folder on one computer (`local:`, in any case).
 * Whether the office takes it is the office server's to check at Save.
 */
export const RepoSchema = ProjectSchema.refine((repo) => !repo.id.toLowerCase().startsWith("local:"), "a repo with a remote, never a folder on one computer");

const ToolName = z.string().min(1).max(MAX_STEP_TOOL_NAME_LENGTH);

/**
 * A step that does its work with AI. Its `brief` ("" while half-made), its `inputs` and the
 * `outputs` it gives; the `tools` it may use, as Claude Code names them; the `experts` it may ask,
 * by key; its own `rules` and `examples`, beside the job's; `repo`, the code it works on (absent:
 * none); `runsCommandsAndWritesFiles`, "Run commands and write files on this computer", under
 * Advanced (absent: it doesn't, and is never given TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES);
 * `inTrialRun` (absent: as whatAStepDoesInATrialRun says); `tries` (absent: its computer's
 * `stepTries`). It fails after its last try: by its `failed` way out if it has one, giving why in
 * `givesWhyItFailed`, else that path ends.
 */
export const AiStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("ai"),
  brief: z.string().max(MAX_STEP_BRIEF_LENGTH),
  inputs: StepVariablesSchema,
  outputs: StepVariablesSchema,
  tools: z.array(ToolName).max(MAX_STEP_TOOLS),
  experts: z.array(z.string().min(1).max(MAX_STEP_EXPERT_KEY_LENGTH)).max(MAX_STEP_EXPERTS),
  rules: RulesSchema,
  examples: ExamplesSchema,
  repo: RepoSchema.optional(),
  runsCommandsAndWritesFiles: z.literal(true).optional(),
  inTrialRun: z.enum(IN_A_TRIAL_RUN).optional(),
  tries: StepTriesSchema.optional(),
  givesWhyItFailed: FlowchartIdSchema.optional(),
});

/** One input of a tool step: named as the tool names it, with a dotted name for a field inside an object input (`values.stage`, `filter.op`). */
export const ToolStepInputSchema = z.object({
  name: z.string().trim().min(1).max(MAX_TOOL_INPUT_NAME_LENGTH),
  from: ValueFromSchema.optional(),
});

/**
 * A step that uses `tool` once. `needs`: what a job template says the step needs, such as "send an
 * email" (#420). The runner builds the tool's input from `inputs`, a text given where the tool takes
 * a list going as a list of one, and reads `outputs` from what the tool gives back. `inTrialRun`,
 * `tries`, `failed` and `givesWhyItFailed` as an AI step's.
 */
export const ToolStepSchema = z.object({
  ...everyStepHolds,
  kind: z.literal("tool"),
  tool: ToolName.optional(),
  needs: z.string().min(1).max(MAX_STEP_TOOL_NAME_LENGTH).optional(),
  inputs: z.array(ToolStepInputSchema).max(MAX_STEP_VARIABLES),
  outputs: StepVariablesSchema,
  inTrialRun: z.enum(IN_A_TRIAL_RUN).optional(),
  tries: StepTriesSchema.optional(),
  givesWhyItFailed: FlowchartIdSchema.optional(),
});

export type InATrialRun = (typeof IN_A_TRIAL_RUN)[number];
export type Repo = z.infer<typeof RepoSchema>;
export type AiStep = z.infer<typeof AiStepSchema>;
export type ToolStepInput = z.infer<typeof ToolStepInputSchema>;
export type ToolStep = z.infer<typeof ToolStepSchema>;
