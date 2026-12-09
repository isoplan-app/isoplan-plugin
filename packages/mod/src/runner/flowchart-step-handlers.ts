// What runs one step of a flowchart job for the walker (flowchart-walker.ts), by kind: the interface
// every kind's handler meets, and the table from kind to handler. A for each is the walker's own,
// since it moves the path itself. Each later kind adds its handler here: AI and tool steps
// (flowchart-step-ai.ts, flowchart-step-tool.ts), review steps (flowchart-step-review.ts), and get,
// set, remove and feedback steps (isoplan-app#452).

import type { FlowchartJob, FlowchartStep, FlowchartStepKind, ReviewStep, RunRecordValue } from "@isoplan/protocol";
import type { JobLimit } from "./employee-run.js";
import { aiStepHandler } from "./flowchart-step-ai.js";
import type { StepForkDeps } from "./flowchart-step-fork.js";
import { LOGIC_STEP_HANDLERS } from "./flowchart-step-logic.js";
import { toolStepHandler } from "./flowchart-step-tool.js";
import type { FlowchartValues } from "./flowchart-run-state.js";

/** Which one of each list a step runs for, outermost first. */
export type WhichOfEachList = { forEach: string; n: number }[];

export interface StepContext<S extends FlowchartStep = FlowchartStep> {
  key: string;
  run: string;
  /** The save the run walks; absent on a trial run. */
  save?: string;
  /** A trial run (isoplan-app#451). */
  trial?: true;
  /** The job as the run started with it. */
  job: FlowchartJob;
  step: S;
  /** The path's variables as the step starts. */
  variables: Readonly<FlowchartValues>;
  of: WhichOfEachList;
  /** Its try, from 1. */
  try: number;
  /** When the run's minutes end: a step's process ends by then. */
  deadline: number;
  /** The limit the run reaches once this step has spent `tokens` (weighted as caps.ts weighs), or null. */
  limitAt(tokens: number): JobLimit | null;
}

/**
 * What a step did. `tokens`: what it spent, weighted, toward the run's limits.
 * - `wayOut`: it took that way out, setting `sets`; `tookIn` in place of the variables it reads;
 *   `onlyShown`, a trial run's step that did nothing outside (flowchart-step-only-show.ts).
 * - `failed`: why, in plain words. It is tried again while it has tries left, then fails.
 * - `waits`: its path waits here (a review step), as the path `id`, until `expiresAt`.
 * - `limit`: its process ended at the run's limit, which ends the run.
 */
export type StepResult = ({ wayOut: string; sets?: FlowchartValues; tookIn?: RunRecordValue[]; onlyShown?: true } | { failed: string } | { waits: { id: string; expiresAt: number } } | { limit: JobLimit }) & { tokens?: number };

export type StepHandler<S extends FlowchartStep = FlowchartStep> = (c: StepContext<S>) => StepResult | Promise<StepResult>;

export type StepHandlers = { [K in FlowchartStepKind]?: StepHandler<Extract<FlowchartStep, { kind: K }>> };

/** The handlers of every kind this computer runs: AI and tool steps, as forks of the employee's trunk, when `forks` is given; review steps by `review` (flowchart-step-review.ts), when given. */
export function flowchartStepHandlers(forks?: StepForkDeps, review?: StepHandler<ReviewStep>): StepHandlers {
  return { ...LOGIC_STEP_HANDLERS, ...(forks && { ai: aiStepHandler(forks), tool: toolStepHandler(forks) }), ...(review && { review }) };
}
