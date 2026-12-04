import { problemOn, quoted, type CheckContext } from "./flowchart-check-context.js";
import type { FlowchartJobProblem } from "./flowchart-job-problem.js";
import { variablesEachStepGives, variablesEachStepReads } from "./flowchart-reach.js";
import { WAY_OUT } from "./flowchart-ids.js";
import type { FlowchartStep } from "./flowchart-steps.js";
import type { FlowchartVariableType, ValueFrom } from "./flowchart-values.js";

// The check's part for a step's variables: each one it names is one the job has, each one it reads
// is one a step a run can reach gives, and each is of the type its field needs.

const NUMBER_TESTS: ReadonlySet<string> = new Set(["is-more-than", "is-less-than", "is-at-most", "is-at-least"]);

/** The problems with the variables `step` names, in no set order: checkFlowchartJob puts them in its fields' order. */
export function stepVariableProblems(context: CheckContext, step: FlowchartStep): FlowchartJobProblem[] {
  const T = quoted(step.title);
  const problems: FlowchartJobProblem[] = [];
  const add = (field: string, says: string) => problems.push(problemOn(step, field, says));
  const variable = (id: string | undefined) => (id === undefined ? undefined : context.variables.get(id));
  /** `id`'s variable when the job has it and it isn't of `type`. */
  const notOf = (id: string | undefined, type: FlowchartVariableType) => {
    const found = variable(id);
    return found !== undefined && found.type !== type ? found : undefined;
  };
  /** Why `value` isn't a number, as the text a problem names, or undefined when it is one (or names a variable the job hasn't). */
  const notANumber = (value: ValueFrom): string | undefined => {
    if ("fixed" in value) return typeof value.fixed === "number" ? undefined : quoted(String(value.fixed));
    const found = notOf(value.variable, "number");
    return found && quoted(found.name);
  };

  for (const { variable: id, field } of variablesEachStepGives(step)) {
    if (!context.variables.has(id)) add(field, `${T} uses a variable the job no longer has.`);
  }
  for (const { variable: id, field } of variablesEachStepReads(step)) {
    const read = variable(id);
    if (read === undefined) add(field, `${T} uses a variable the job no longer has.`);
    else if (!context.givers.has(id)) add(field, `${T} takes ${quoted(read.name)}, which no step gives.`);
  }

  if ("givesWhyItFailed" in step) {
    const notText = notOf(step.givesWhyItFailed, "text");
    if (notText) add("givesWhyItFailed", `${T} gives why it failed in ${quoted(notText.name)}, which isn't text.`);
  }

  switch (step.kind) {
    case "review": {
      const gives = [
        ["givesTheAnswer", step.givesTheAnswer, "its owner's answer"],
        ["givesWhatWasChanged", step.givesWhatWasChanged, "what was changed"],
        ["givesTheCorrection", step.givesTheCorrection, "the correction"],
      ] as const;
      for (const [field, id, what] of gives) {
        const notText = notOf(id, "text");
        if (notText) add(field, `${T} gives ${what} in ${quoted(notText.name)}, which isn't text.`);
      }
      break;
    }
    case "if-else": {
      const tested = variable(step.variable);
      if (tested === undefined) break;
      const V = quoted(tested.name);
      if (tested.type === "list") {
        if (step.test !== "is-empty") add("test", `${T} can only test whether ${V} is empty, since it is a list.`);
        break;
      }
      if (NUMBER_TESTS.has(step.test)) {
        const notNumber = tested.type === "number" ? step.with && notANumber(step.with) : V;
        if (notNumber) add("test", `${T} compares ${notNumber} as a number, but it isn't one.`);
        break;
      }
      if (step.test === "is-empty" || step.with === undefined) break;
      const against = step.with;
      if (tested.type === "yes-or-no") {
        const other = "variable" in against ? variable(against.variable) : undefined;
        const fits = "fixed" in against ? typeof against.fixed === "boolean" : other === undefined || other.type === "yes-or-no";
        if (!fits) add("with", `${T} tests ${V}, which is yes or no, against something else.`);
      } else if (tested.type === "one-of" && "fixed" in against && !(tested.options ?? []).includes(String(against.fixed))) {
        add("with", `${T} tests ${V} against ${quoted(String(against.fixed))}, which isn't one of its choices.`);
      }
      break;
    }
    case "switch": {
      const matched = variable(step.variable);
      if (matched?.type === "list") add("variable", `${T} matches ${quoted(matched.name)}, which is a list.`);
      if (matched?.type === "one-of") {
        for (const wayOut of step.waysOut) {
          if (wayOut.id === WAY_OUT.otherwise || wayOut.label.trim() === "" || (matched.options ?? []).includes(wayOut.label)) continue;
          add(`waysOut.${wayOut.id}`, `${T} matches ${quoted(wayOut.label)}, which ${quoted(matched.name)} can never be.`);
        }
      }
      break;
    }
    case "for-each": {
      const list = notOf(step.list, "list");
      if (list) add("list", `${T} goes through ${quoted(list.name)}, which isn't a list.`);
      const each = notOf(step.each, "text");
      if (each) add("each", `${T} gives each one as ${quoted(each.name)}, which isn't text.`);
      break;
    }
    case "counter": {
      const counts = notOf(step.counts, "number");
      if (counts) add("counts", `${T} counts in ${quoted(counts.name)}, which isn't a number.`);
      break;
    }
    case "feedback": {
      const correction = notOf(step.correction, "text");
      if (correction) add("correction", `${T} learns from ${quoted(correction.name)}, which isn't text.`);
      break;
    }
    case "get":
    case "set":
    case "remove": {
      step.key.forEach((part, i) => {
        const list = "variable" in part ? variable(part.variable) : undefined;
        if (list?.type === "list") add(`key.${i}`, `${T} builds its key from ${quoted(list.name)}, which is a list.`);
      });
      if (step.kind === "get") {
        const found = notOf(step.givesWhetherFound, "yes-or-no");
        if (found) add("givesWhetherFound", `${T} says whether it found a value in ${quoted(found.name)}, which isn't yes or no.`);
      }
      if (step.kind === "set" && step.how === "add" && step.value !== undefined) {
        const notNumber = notANumber(step.value);
        if (notNumber) add("value", `${T} adds to a number, but ${notNumber} isn't one.`);
      }
      break;
    }
  }
  return problems;
}
