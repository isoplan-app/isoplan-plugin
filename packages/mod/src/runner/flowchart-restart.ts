// What the runner's start does with a builder-made employee's run it stopped during (isoplan-app#450):
// each path whose step was running (flowchart-walker.ts leaves it marked so) is resumed or ended, and
// a record line for that step, `cutShortByARestart`, says which.
// - A step that only reads runs again: a logic step, a review step (what waits is Isoplan's own), an
//   AI step whose tools all only read and that doesn't run commands or write files, and a tool step
//   whose tool only reads. Its line has no `failed`, and the next line for the same step and `of` is it
//   run again.
// - A step that may have sent or changed something outside never runs again. Its line says
//   STOPPED_WHILE_IT_RAN, and its path takes the step's `failed` way out, giving why in
//   `givesWhyItFailed`, if it has one; else only that path ends, as a step's failure ends it.
// - Paths that wait at a review step, and paths that weren't running a step, are left as they are.

import { MAX_VARIABLE_TEXT_LENGTH, variablesEachStepReads, WAY_OUT, type FlowchartStep } from "@isoplan/protocol";
import type { FlowchartPath, FlowchartRunState, FlowchartValues } from "./flowchart-run-state.js";

/** Why a step cut short by a restart isn't run again, as its record line says it. */
export const STOPPED_WHILE_IT_RAN = "The Isoplan app stopped while this step ran; check whether it was done.";

/** Whether running `step` again changes nothing outside, by whether each tool it uses only reads. */
export function stepOnlyReads(step: FlowchartStep, toolOnlyReads: (name: string) => boolean): boolean {
  switch (step.kind) {
    case "start":
    case "if-else":
    case "switch":
    case "for-each":
    case "counter":
    case "review":
      return true;
    case "ai":
      return step.runsCommandsAndWritesFiles !== true && step.tools.every(toolOnlyReads);
    case "tool":
      return step.tool !== undefined && toolOnlyReads(step.tool);
    default:
      return false;
  }
}

/** One path cut short by the restart: `resumed`, its step runs again; else it was ended. */
export interface PathCutShort {
  path: string;
  step: string;
  resumed: boolean;
}

/** Resumes or ends each path of `state` whose step was running when the runner stopped. */
export async function restartFlowchartRun(state: FlowchartRunState, toolOnlyReads: (name: string) => boolean, now: () => number, log: (text: string) => void): Promise<PathCutShort[]> {
  const { job, run } = state.started;
  const steps = new Map(job.steps.map((s) => [s.id, s]));
  const iso = (t: number) => new Date(t).toISOString();
  const nameOf = (variable: string) => job.variables.find((v) => v.id === variable)?.name ?? variable;
  const cut: PathCutShort[] = [];
  for (const p of state.paths().filter((x) => x.running && !x.waits)) {
    const step = steps.get(p.at)!;
    const since = p.running!.since;
    const values = p.variables ?? state.variables();
    const resumed = stepOnlyReads(step, toolOnlyReads);
    const tookIn = variablesEachStepReads(step).map(({ variable }) => ({ name: nameOf(variable), variable, ...(values[variable] !== undefined && { value: values[variable] }) }));
    await state.addLine({ step: step.id, ...(p.forEaches.length > 0 && { of: p.forEaches.map(({ forEach, n }) => ({ forEach, n })) }), startedAt: iso(since), endedAt: iso(now()), tookIn, gaveOut: [], cutShortByARestart: true, ...(!resumed && { failed: STOPPED_WHILE_IT_RAN }) });
    log(`builder-made employee run ${run}: the runner stopped while "${step.title}" ran, so ${resumed ? "it runs again, since it only reads" : "it isn't run again, since it may have sent or changed something"}`);
    delete p.running;
    cut.push({ path: p.id, step: step.id, resumed });
    if (resumed) {
      await state.setPath(p);
      continue;
    }
    const failedWay = step.waysOut.find((w) => w.id === WAY_OUT.failed);
    const gives = failedWay && "givesWhyItFailed" in step ? step.givesWhyItFailed : undefined;
    if (gives !== undefined) {
      const set: FlowchartValues = { ...values, [gives]: STOPPED_WHILE_IT_RAN.slice(0, MAX_VARIABLE_TEXT_LENGTH) };
      if (p.variables) p.variables = set;
      else await state.setVariables(set);
    }
    await goOn(state, p, failedWay?.to ?? null);
  }
  return cut;
}

// The path goes on from `to`; with none, it ends: one a for each gave goes back to it for the next, as the walker's.
async function goOn(state: FlowchartRunState, p: FlowchartPath, to: string | null) {
  if (to !== null) {
    p.at = to;
    return state.setPath(p);
  }
  const inner = p.forEaches.at(-1);
  if (!inner || (p.carriedOn && p.forEaches.length <= p.carriedOn.within)) return state.removePath(p.id);
  p.at = inner.forEach;
  return state.setPath(p);
}
