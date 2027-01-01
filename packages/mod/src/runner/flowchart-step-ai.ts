// An AI step of a builder-made employee's run (isoplan-app#450, CONTEXT.md: AI step): one fork of its
// newest generation (flowchart-step-fork.ts), told its brief, its inputs by name with their values on
// this path, its own rules and examples, its experts, its repo's read clone, and what it gives back
// (prompts/employee-flowchart-step.md). It may use only its own tools, ask only its own experts, and
// run commands and write files only with its "Run commands and write files on this computer" setting.
// With experts switched off on this computer (isoplan-app#545) a step that names some runs without them,
// and its record line says so beside its inputs, also when it fails.
// An input no step has set on this path fails it in words, before any fork. Given its employee's
// storage, it first reads what it learned there (flowchart-step-feedback.ts) and is told it; a read
// that fails fails the step. In a trial run where it only shows, it is forked through `forkAnAiStep`
// with its tools narrowed (flowchart-step-only-show.ts).

import { expertDisplayName, type AiStep, type RunRecordValue } from "@isoplan/protocol";
import { aiStepPrompt } from "./builder-employee-prompts.js";
import { flowchartRepoFolder } from "./builder-employee-trunk.js";
import type { EmployeeStorageClient } from "./employee-storage-client.js";
import { whatAStepLearned } from "./flowchart-step-feedback.js";
import { forkAStep, type StepForkDeps } from "./flowchart-step-fork.js";
import type { StepContext, StepHandler, StepResult } from "./flowchart-step-handlers.js";

/** What a step's record line says it took in when it ran without the experts it names. */
const ranWithout = (experts: readonly string[]): RunRecordValue => ({ name: "Ran without its experts", value: `Experts are switched off on this computer, so it couldn't ask: ${experts.map(expertDisplayName).join(", ")}.` });

/** Forks the AI step `c.step` as `step` has it (its tools, and whether it runs commands), told what it learned in `storage` and `more` after its prompt. */
export async function forkAnAiStep(d: StepForkDeps, storage: EmployeeStorageClient | undefined, c: StepContext<AiStep>, step: AiStep = c.step, more = ""): Promise<StepResult> {
  const { job, variables } = c;
  const unset = step.inputs.find((id) => variables[id] === undefined);
  if (unset !== undefined) return { failed: `"${step.title}" can't use "${job.variables.find((v) => v.id === unset)?.name ?? unset}": no step has set it on this path.` };
  const learned = storage ? await whatAStepLearned(storage, c, c.step) : null;
  if (learned && "failed" in learned) return learned;
  const repo = step.repo ? `${step.repo.name}, at ${flowchartRepoFolder(d.dir, step.repo)}` : null;
  const off = d.expertsEnabled === false && step.experts.length > 0;
  const experts = off ? [] : step.experts;
  const prompt = (await aiStepPrompt(d.appDir, job, { ...step, experts }, variables, repo, learned?.learned ?? null)) + more;
  const r = await forkAStep(d, c, { prompt, tools: step.tools, experts, ...(off && { expertsOff: true }), runsCommandsAndWritesFiles: step.runsCommandsAndWritesFiles === true });
  return off ? { ...r, alsoTookIn: [ranWithout(step.experts)] } : r;
}

export function aiStepHandler(d: StepForkDeps, storage?: EmployeeStorageClient): StepHandler<AiStep> {
  return (c) => forkAnAiStep(d, storage, c);
}
