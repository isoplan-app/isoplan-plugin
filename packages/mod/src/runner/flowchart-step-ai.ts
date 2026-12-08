// An AI step of a builder-made employee's run (isoplan-app#450, CONTEXT.md: AI step): one fork of its
// newest generation (flowchart-step-fork.ts), told its brief, its inputs by name with their values on
// this path, its own rules and examples, its experts, its repo's read clone, and what it gives back
// (prompts/employee-flowchart-step.md). It may use only its own tools, ask only its own experts, and
// run commands and write files only with its "Run commands and write files on this computer" setting.
// An input no step has set on this path fails it in words, before any fork.

import type { AiStep } from "@isoplan/protocol";
import { aiStepPrompt } from "./builder-employee-prompts.js";
import { flowchartRepoFolder } from "./builder-employee-trunk.js";
import { forkAStep, type StepForkDeps } from "./flowchart-step-fork.js";
import type { StepHandler } from "./flowchart-step-handlers.js";

export function aiStepHandler(d: StepForkDeps): StepHandler<AiStep> {
  return async (c) => {
    const { job, step, variables } = c;
    const unset = step.inputs.find((id) => variables[id] === undefined);
    if (unset !== undefined) return { failed: `"${step.title}" can't use "${job.variables.find((v) => v.id === unset)?.name ?? unset}": no step has set it on this path.` };
    const repo = step.repo ? `${step.repo.name}, at ${flowchartRepoFolder(d.dir, step.repo)}` : null;
    const prompt = await aiStepPrompt(d.appDir, job, step, variables, repo);
    return forkAStep(d, c, { prompt, tools: step.tools, experts: step.experts, runsCommandsAndWritesFiles: step.runsCommandsAndWritesFiles === true });
  };
}
