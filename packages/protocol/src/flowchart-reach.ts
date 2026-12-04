import { WAY_OUT } from "./flowchart-ids.js";
import type { FlowchartJob } from "./flowchart-job.js";
import type { StorageKeyPart } from "./flowchart-steps-storage.js";
import type { FlowchartStep } from "./flowchart-steps.js";
import type { ValueFrom } from "./flowchart-values.js";

// Which steps a run can reach, and which variables each step reads and gives, as the check, the
// page and whoever walks a job see them.

/** A variable a step names, and the field it names it in: a dotted path from the step (`inputs.0`, `with`, `key.1`). */
export type VariableInAField = { variable: string; field: string };

/** The steps a run can reach: from the start, along arrows. */
export function stepsARunCanReach(job: FlowchartJob): Set<string> {
  const byId = new Map(job.steps.map((step) => [step.id, step]));
  const start = job.steps.find((step) => step.kind === "start");
  const reached = new Set<string>();
  const toVisit = start ? [start.id] : [];
  for (let id = toVisit.pop(); id !== undefined; id = toVisit.pop()) {
    if (reached.has(id)) continue;
    reached.add(id);
    for (const wayOut of byId.get(id)?.waysOut ?? []) if (wayOut.to !== null && !reached.has(wayOut.to)) toVisit.push(wayOut.to);
  }
  return reached;
}

const each = (variables: readonly string[], field: string): VariableInAField[] => variables.map((variable, i) => ({ variable, field: `${field}.${i}` }));
const one = (variable: string | undefined, field: string): VariableInAField[] => (variable === undefined ? [] : [{ variable, field }]);
const from = (value: ValueFrom | StorageKeyPart | undefined, field: string): VariableInAField[] => (value !== undefined && "variable" in value ? [{ variable: value.variable, field }] : []);

/** The variables a step reads, in its fields' order. */
export function variablesEachStepReads(step: FlowchartStep): VariableInAField[] {
  switch (step.kind) {
    case "ai":
      return each(step.inputs, "inputs");
    case "tool":
      return step.inputs.flatMap((input, i) => from(input.from, `inputs.${i}.from`));
    case "review":
      return each(step.shows, "shows");
    case "if-else":
      return [...one(step.variable, "variable"), ...from(step.with, "with")];
    case "switch":
      return one(step.variable, "variable");
    case "for-each":
      return one(step.list, "list");
    case "feedback":
      return [...one(step.correction, "correction"), ...each(step.whatWasCorrected, "whatWasCorrected")];
    case "get":
    case "remove":
      return step.key.flatMap((part, i) => from(part, `key.${i}`));
    case "set":
      return [...step.key.flatMap((part, i) => from(part, `key.${i}`)), ...from(step.value, "value")];
    case "start":
    case "counter":
      return [];
  }
}

/** The variables a step gives, in its fields' order. A review step gives the variables it lets its owner change. */
export function variablesEachStepGives(step: FlowchartStep): VariableInAField[] {
  switch (step.kind) {
    case "ai":
    case "tool":
      return [...each(step.outputs, "outputs"), ...one(step.givesWhyItFailed, "givesWhyItFailed")];
    case "review":
      return [
        ...each(step.canChange, "canChange"),
        ...one(step.givesTheAnswer, "givesTheAnswer"),
        ...one(step.givesWhatWasChanged, "givesWhatWasChanged"),
        ...one(step.givesTheCorrection, "givesTheCorrection"),
      ];
    case "for-each":
      return one(step.each, "each");
    case "counter":
      return one(step.counts, "counts");
    case "get":
      return [...one(step.givesTheValue, "givesTheValue"), ...one(step.givesWhetherFound, "givesWhetherFound"), ...one(step.givesWhyItFailed, "givesWhyItFailed")];
    case "feedback":
    case "set":
    case "remove":
      return one(step.givesWhyItFailed, "givesWhyItFailed");
    case "start":
    case "if-else":
    case "switch":
      return [];
  }
}

/** For each variable that one of `steps` gives, the ids of those steps, in the job's order. */
export function stepsThatGiveEachVariable(job: FlowchartJob, steps: Set<string>): Map<string, string[]> {
  const givers = new Map<string, string[]>();
  for (const step of job.steps) {
    if (!steps.has(step.id)) continue;
    for (const { variable } of variablesEachStepGives(step)) {
      const ids = givers.get(variable) ?? [];
      if (!ids.includes(step.id)) givers.set(variable, [...ids, step.id]);
    }
  }
  return givers;
}

/**
 * The for eaches whose `done` arrow leads to `step`: a path given one by any of them leaves it on
 * reaching `step`, and goes on from there (CONTEXT.md: For each).
 */
export function forEachesLeftAt(job: FlowchartJob, step: string): string[] {
  return job.steps.filter((forEach) => forEach.kind === "for-each" && forEach.waysOut.some((wayOut) => wayOut.id === WAY_OUT.done && wayOut.to === step)).map((forEach) => forEach.id);
}
