import type { ConnectedTool } from "./connected-tool.js";
import type { AiStep, InATrialRun, ToolStep } from "./flowchart-steps-ai-and-tool.js";
import { JOB_BUILT_IN_TOOLS } from "./messages.js";

// What an AI or tool step does in a trial run (CONTEXT.md: Trial run; #423). This module reads
// messages.ts, so messages.ts never imports it.

const BUILT_IN: ReadonlySet<string> = new Set(JOB_BUILT_IN_TOOLS);

/**
 * The step's own `inTrialRun`; else `do-it` where everything it would use only reads (a tool step:
 * its tool; an AI step: every tool it lists), that is a built-in of JOB_BUILT_IN_TOOLS or a tool the
 * computer's list marks `onlyReads`, and an AI step doesn't run commands and write files; else
 * `only-show`. Whoever starts a trial run fills `stepsInTrialRun` with it.
 */
export function whatAStepDoesInATrialRun(step: AiStep | ToolStep, toolsOnTheComputer: readonly ConnectedTool[]): InATrialRun {
  if (step.inTrialRun !== undefined) return step.inTrialRun;
  if (step.kind === "ai" && step.runsCommandsAndWritesFiles) return "only-show";
  const onlyReads = new Set(toolsOnTheComputer.filter((tool) => tool.onlyReads).map((tool) => tool.name));
  const uses = step.kind === "tool" ? (step.tool === undefined ? [] : [step.tool]) : step.tools;
  return uses.every((tool) => BUILT_IN.has(tool) || onlyReads.has(tool)) ? "do-it" : "only-show";
}
