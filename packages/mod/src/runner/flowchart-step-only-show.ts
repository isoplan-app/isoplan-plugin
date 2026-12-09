// What an AI or tool step does in a trial run (isoplan-app#451, CONTEXT.md: Trial run), as the office
// filled `stepsInTrialRun` with whatAStepDoesInATrialRun. A step set to `do-it` runs as in a real run.
// One set to `only-show` does nothing outside, its record line marked `onlyShown`:
// - A tool step makes no call. Its line takes in the inputs it would have used its tool with, by
//   their names, and it gives nothing; its path carries on by `next`. An input with no value fails it
//   in words, as in a real run.
// - An AI step still runs, allowed only its tools that only read (a built-in of JOB_BUILT_IN_TOOLS, or
//   one this computer's list marks `onlyReads`) and give_outputs, with no commands and no files
//   written. It is told which of its tools are held back
//   (prompts/employee-flowchart-step-only-show.md), so what it gives back says what it would have
//   done with them. A step whose every tool is held back runs with none, as a step that writes.

import { WAY_OUT, type AiStep, type FlowchartValue, type InATrialRun, type ReviewStep, type RunRecordValue, type ToolStep } from "@isoplan/protocol";
import { listOrNone } from "./builder-employee-prompts.js";
import { loadEmployeePrompt } from "./employee.js";
import type { EmployeeStorageClient } from "./employee-storage-client.js";
import { forkAnAiStep } from "./flowchart-step-ai.js";
import type { StepForkDeps } from "./flowchart-step-fork.js";
import { flowchartStepHandlers, type StepHandler, type StepHandlers, type StepResult } from "./flowchart-step-handlers.js";
import { fill } from "./prompts.js";

/** A tool step that only shows: no call, its inputs as it would have used its tool with them. */
export const onlyShownToolStep: StepHandler<ToolStep> = (c) => {
  const { job, step, variables } = c;
  if (step.tool === undefined) return { failed: `"${step.title}" has no tool to use.` };
  const tookIn: RunRecordValue[] = [];
  for (const { name, from } of step.inputs) {
    if (from === undefined) return { failed: `"${step.title}" has no value for its input "${name}".` };
    if ("fixed" in from) {
      tookIn.push({ name, value: from.fixed });
      continue;
    }
    const value: FlowchartValue | undefined = variables[from.variable];
    if (value === undefined) return { failed: `"${step.title}" can't use "${job.variables.find((v) => v.id === from.variable)?.name ?? from.variable}": no step has set it on this path.` };
    tookIn.push({ name, variable: from.variable, value });
  }
  return { wayOut: WAY_OUT.next, tookIn, onlyShown: true };
};

/** An AI step that only shows: allowed only its tools that only read, told of the others. */
export function onlyShownAiStep(d: StepForkDeps, storage: EmployeeStorageClient, toolOnlyReads: (name: string) => boolean): StepHandler<AiStep> {
  return async (c) => {
    const { step } = c;
    const heldBack = step.tools.filter((t) => !toolOnlyReads(t));
    const commands = step.runsCommandsAndWritesFiles === true;
    const more = heldBack.length > 0 || commands ? `\n\n${fill(await loadEmployeePrompt(d.appDir, "employee-flowchart-step-only-show"), { withheld: listOrNone(heldBack), commands: commands ? "yes" : "no" })}` : "";
    const { runsCommandsAndWritesFiles: _, ...rest } = step;
    const r: StepResult = await forkAnAiStep(d, storage, c, { ...rest, tools: step.tools.filter(toolOnlyReads) }, more);
    return "wayOut" in r ? { ...r, onlyShown: true } : r;
  };
}

/** The handlers of a trial run: each AI and tool step does what `stepsInTrialRun` says (absent: only show), the rest as in a real run; get, set and remove steps see it is a trial run (flowchart-step-storage.ts), and a feedback step works for real. */
export function trialRunStepHandlers(forks: StepForkDeps, review: StepHandler<ReviewStep>, storage: EmployeeStorageClient, stepsInTrialRun: Readonly<Record<string, InATrialRun>>, toolOnlyReads: (name: string) => boolean): StepHandlers {
  const real = flowchartStepHandlers(forks, review, storage);
  const onlyShows = (step: string) => stepsInTrialRun[step] !== "do-it";
  const ai = onlyShownAiStep(forks, storage, toolOnlyReads);
  return {
    ...real,
    ai: (c) => (onlyShows(c.step.id) ? ai(c) : real.ai!(c)),
    tool: (c) => (onlyShows(c.step.id) ? onlyShownToolStep(c) : real.tool!(c)),
  };
}
