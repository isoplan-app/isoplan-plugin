// What a builder-made employee is told (isoplan-app#450): its grounding, which describes how its job's
// steps come to it, its rules and its examples; an AI step's prompt, with its brief, its inputs by
// name, what it learned (isoplan-app#452) and what it gives back; a tool step's, with the one input
// it uses its tool with; a feedback step's, with the correction, what was corrected and what each
// step it improves learned so far; and the turn that asks again for what a step gives back. Every sentence is in the prompt files
// (prompts/employee-flowchart-*.md); this fills them with the job's and the run's values only.
// A value is written as JSON, as give_outputs takes it back: a yes or no is true or false.

import type { AiStep, FeedbackStep, FlowchartJob, FlowchartValue, FlowchartVariable, ToolStep, WhatAStepLearned } from "@isoplan/protocol";
import { loadEmployeePrompt } from "./employee.js";
import type { FlowchartValues } from "./flowchart-run-state.js";
import { fill } from "./prompts.js";

/** A list of lines, each as `- line`, or `none`. */
export const listOrNone = (lines: readonly string[]) => (lines.length ? lines.map((x) => `- ${x.trim().replace(/\n/g, "\n  ")}`).join("\n") : "none");

const variableOf = (job: FlowchartJob, id: string) => job.variables.find((v) => v.id === id);

// What a variable holds, as give_outputs takes it.
const kindOf = (v: FlowchartVariable) =>
  ({ text: "text", number: "a number", "yes-or-no": "true or false", "one-of": `one of ${(v.options ?? []).map((o) => JSON.stringify(o)).join(", ")}`, list: "a list of texts" })[v.type];

/** Each of `outputs` by name, with what it holds. */
export function outputsOf(job: FlowchartJob, outputs: readonly string[]): string {
  return listOrNone(outputs.flatMap((id) => {
    const v = variableOf(job, id);
    return v ? [`${v.name}: ${kindOf(v)}`] : [];
  }));
}

/** Each of `inputs` by name, with its value on this path. */
function inputsOf(job: FlowchartJob, inputs: readonly string[], values: Readonly<FlowchartValues>): string {
  return listOrNone(inputs.map((id) => `${variableOf(job, id)?.name ?? id}: ${JSON.stringify(values[id] as FlowchartValue)}`));
}

/** A grounding's values for a flowchart job, but its name and experts, which the trunk adds. */
export function flowchartGroundingValues(job: FlowchartJob, tools: readonly string[], repos: readonly string[]): Record<string, string> {
  return { tools: tools.length ? tools.join(", ") : "none", rules: listOrNone(job.rules), examples: listOrNone(job.examples), repos: listOrNone(repos) };
}

/** An AI step's prompt: `repo`, its read clone's folder and name, when it has one; `learned`, what it learned, when anything. */
export async function aiStepPrompt(appDir: string, job: FlowchartJob, step: AiStep, values: Readonly<FlowchartValues>, repo: string | null, learned: WhatAStepLearned | null): Promise<string> {
  return fill(await loadEmployeePrompt(appDir, "employee-flowchart-step"), {
    title: step.title,
    brief: step.brief.trim(),
    inputs: inputsOf(job, step.inputs, values),
    rules: listOrNone(step.rules),
    examples: listOrNone(step.examples),
    learnedRules: listOrNone(learned?.rules ?? []),
    learnedExamples: listOrNone(learned?.examples ?? []),
    tools: step.tools.length ? step.tools.join(", ") : "none",
    experts: step.experts.length ? step.experts.join(", ") : "none",
    repo: repo ?? "none",
    commands: step.runsCommandsAndWritesFiles ? "yes" : "no",
    outputs: outputsOf(job, step.outputs),
  });
}

/** A tool step's prompt: the input its tool is used with. */
export async function toolStepPrompt(appDir: string, job: FlowchartJob, step: ToolStep & { tool: string }, input: Record<string, unknown>): Promise<string> {
  return fill(await loadEmployeePrompt(appDir, "employee-flowchart-tool-step"), { title: step.title, tool: step.tool, input: JSON.stringify(input, null, 2), outputs: outputsOf(job, step.outputs) });
}

/** The turn that asks once more for what a step gives back: `outputs` by variable id, or `named`, each line as given. */
export async function giveOutputsAgainPrompt(appDir: string, job: FlowchartJob, outputs: readonly string[], named?: readonly string[]): Promise<string> {
  return fill(await loadEmployeePrompt(appDir, "employee-flowchart-give-outputs-again"), { outputs: named ? listOrNone(named) : outputsOf(job, outputs) });
}

/** A feedback step's prompt: `correction`, and each AI step it improves with what it learned so far. */
export async function feedbackStepPrompt(appDir: string, job: FlowchartJob, step: FeedbackStep, values: Readonly<FlowchartValues>, correction: string, improves: readonly { step: AiStep; learned: WhatAStepLearned }[], maxCharacters: number): Promise<string> {
  return fill(await loadEmployeePrompt(appDir, "employee-feedback-step"), {
    title: step.title,
    correction: correction.trim(),
    corrected: inputsOf(job, step.whatWasCorrected, values),
    steps: listOrNone(improves.map(({ step: s, learned }) => `${s.id}: "${s.title}"\nIts brief: ${s.brief.trim()}\nWhat it learned so far: ${JSON.stringify(learned)}`)),
    maxCharacters: maxCharacters.toLocaleString("en"),
  });
}
