// A tool step of a builder-made employee's run (isoplan-app#450, CONTEXT.md: Tool step): its tool used
// once. No code here can call its owner's connector or skill without Claude Code (isoplan-app#413), so
// it is a fork of its newest generation on runner.json's `employees.stepModels.tool`, allowed only its
// tool and give_outputs, told to use the tool once with the input as given and give back what the
// step names (prompts/employee-flowchart-tool-step.md).
// - The input is built from the step's inputs: each a variable's value on this path, or one the job
//   fixes, a dotted name (`values.stage`) a field inside an object.
// - A step with no tool, an input with no value, or one whose variable no step has set on this path
//   fails it in words, before any fork.

import type { FlowchartFixedValue, FlowchartValue, ToolStep } from "@isoplan/protocol";
import { toolStepPrompt } from "./builder-employee-prompts.js";
import { forkAStep, type StepForkDeps } from "./flowchart-step-fork.js";
import type { StepContext, StepHandler } from "./flowchart-step-handlers.js";

type Built = { input: Record<string, unknown> } | { failed: string };

/** The input `step` uses its tool with, from the path's values. */
export function toolStepInput(c: Pick<StepContext<ToolStep>, "job" | "step" | "variables">): Built {
  const { job, step, variables } = c;
  const input: Record<string, unknown> = {};
  for (const { name, from } of step.inputs) {
    if (from === undefined) return { failed: `"${step.title}" has no value for its input "${name}".` };
    let value: FlowchartValue | FlowchartFixedValue | undefined;
    if ("fixed" in from) value = from.fixed;
    else {
      value = variables[from.variable];
      if (value === undefined) return { failed: `"${step.title}" can't use "${job.variables.find((v) => v.id === from.variable)?.name ?? from.variable}": no step has set it on this path.` };
    }
    const parts = name.split(".");
    let into = input;
    for (const part of parts.slice(0, -1)) {
      const inner = into[part];
      into = (into[part] = inner && typeof inner === "object" && !Array.isArray(inner) ? inner : {}) as Record<string, unknown>;
    }
    into[parts.at(-1)!] = value;
  }
  return { input };
}

export function toolStepHandler(d: StepForkDeps): StepHandler<ToolStep> {
  return async (c) => {
    const { step } = c;
    if (step.tool === undefined) return { failed: `"${step.title}" has no tool to use.` };
    const built = toolStepInput(c);
    if ("failed" in built) return built;
    const prompt = await toolStepPrompt(d.appDir, c.job, { ...step, tool: step.tool }, built.input);
    return forkAStep(d, c, { prompt, tools: [step.tool], experts: [], runsCommandsAndWritesFiles: false, model: (await d.settings()).employees.stepModels.tool });
  };
}
