// Walks one run of a builder-made employee's job (isoplan-app#450), one path at a time, from the
// start, through the save the run started with (flowchart-run-state.ts). Each step is run by its
// kind's handler (flowchart-step-handlers.ts); a for each is walked here, since it moves the path:
// - A way out with no arrow ends its path. A path a for each gave one to is then over with that one,
//   and the for each gives the next; so is one that waits at a review step, or comes back to the for
//   each. When the list is done, the for each goes on by `done`.
// - Leaving early: a path that reaches the step a for each's `done` arrow leads to leaves that for
//   each, and every for each it entered inside it, and goes on from that step.
// - A path that waits at a review step is kept with its own copy of the variables and its place in
//   each for each, by the id its handler gave; the run goes on with the rest.
// - A path an answer or a review step's time carried on (flowchart-step-review.ts) is walked alone,
//   by its id. It is over where it ends inside, or comes back to, a for each it was in as it waited:
//   that for each gave the next long since. A for each it enters after it was carried on gives each
//   one in turn and goes on by `done`. A walk of the run's own paths leaves it alone.
// - AI, tool and feedback steps are tried `tries` times (absent: the computer's `stepTries`). A step
//   that fails takes its `failed` way out, giving why in `givesWhyItFailed`, if it has one; else only
//   its path ends. Either way its record line and the runner log say which step, for which one of
//   each list, and why.
// - Its limits (the job's, else runner.json's): its minutes, the day's minutes left, its tokens and
//   the day's, checked before each step and given to each step's process. One reached ends the run,
//   `stopped`.
// - While the runner stops (`closed`), it leaves the run as it is on disk, a running step marked so,
//   for the next start (flowchart-restart.ts).
// - A trial run (isoplan-app#451) goes through only the first `firstOfEachList` of each list.

import { forEachesLeftAt, MAX_VARIABLE_TEXT_LENGTH, variablesEachStepReads, WAY_OUT, type FlowchartJob, type FlowchartStep, type ForEachStep, type RunRecordStep, type RunRecordValue } from "@isoplan/protocol";
import type { EmployeesSettings } from "./employee.js";
import type { JobLimit } from "./employee-run.js";
import type { FlowchartPath, FlowchartRunState, FlowchartValues } from "./flowchart-run-state.js";
import type { StepHandler, StepHandlers, StepResult, WhichOfEachList } from "./flowchart-step-handlers.js";

/** The kinds tried again when they fail. */
const TRIED: ReadonlySet<string> = new Set(["ai", "tool", "feedback"]);

export interface FlowchartRunLimits {
  runMinutes: number;
  dayMinutes: number;
  runTokens: number;
  dayTokens: number;
}

/** A job's limits, the job's own else runner.json's. */
export function flowchartLimitsOf(job: FlowchartJob, s: Pick<EmployeesSettings, keyof FlowchartRunLimits>): FlowchartRunLimits {
  const l = job.limits ?? {};
  return { runMinutes: l.runMinutes ?? s.runMinutes, dayMinutes: l.dayMinutes ?? s.dayMinutes, runTokens: l.runTokens ?? s.runTokens, dayTokens: l.dayTokens ?? s.dayTokens };
}

export interface WalkFlowchartOptions {
  key: string;
  state: FlowchartRunState;
  handlers: StepHandlers;
  /** How often an AI, tool or feedback step is tried when its job doesn't say. */
  stepTries: number;
  limits: FlowchartRunLimits;
  /** The minutes and weighted tokens the employee spent in the 24 hours before this walk. */
  dayMinutesSpent: number;
  dayTokensSpent: number;
  /** Whether the runner is stopping. */
  closed?: () => boolean;
  /** Walk only this path, one an answer or a review step's time carried on; absent: every path that neither waits nor was carried on. */
  path?: string;
  /** A path started to wait at a review step, and is on disk. */
  waited?: (p: FlowchartPath) => void;
  now: () => number;
  log: (text: string) => void;
}

/** `ran`: no path walks any more (some may wait); `stopped`: at `limit`; `left`: the runner stopped, and the run waits on disk for its next start. */
export type WalkOutcome = { outcome: "ran" } | { outcome: "stopped"; limit: JobLimit } | { outcome: "left" };

const LEFT: WalkOutcome = { outcome: "left" };

/** Walks every path of the run in `o.state` that doesn't wait, until none is left. */
export async function walkFlowchartRun(o: WalkFlowchartOptions): Promise<WalkOutcome> {
  const { state, limits } = o;
  const { job, run } = state.started;
  const steps = new Map(job.steps.map((s) => [s.id, s]));
  const closed = o.closed ?? (() => false);
  const minutesLeft = limits.dayMinutes - o.dayMinutesSpent;
  const deadline = o.now() + Math.min(limits.runMinutes, minutesLeft) * 60000;
  const deadlineIs: JobLimit = limits.runMinutes <= minutesLeft ? "run-minutes" : "day-minutes";
  let tokens = 0;
  const limitAt = (more: number): JobLimit | null =>
    o.now() >= deadline ? deadlineIs : tokens + more > limits.runTokens ? "run-tokens" : o.dayTokensSpent + tokens + more >= limits.dayTokens ? "day-tokens" : null;

  const iso = (t: number) => new Date(t).toISOString();
  const nameOf = (variable: string) => job.variables.find((v) => v.id === variable)?.name ?? variable;
  const shown = (variables: readonly string[], values: FlowchartValues): RunRecordValue[] =>
    variables.map((variable) => ({ name: nameOf(variable), variable, ...(values[variable] !== undefined && { value: values[variable] }) }));
  const valuesOf = (p: FlowchartPath) => p.variables ?? state.variables();
  const setValues = (p: FlowchartPath, values: FlowchartValues) => (p.variables ? ((p.variables = values), state.setPath(p)) : state.setVariables(values));
  const ofOf = (p: FlowchartPath): WhichOfEachList => p.forEaches.map(({ forEach, n }) => ({ forEach, n }));
  const forWhich = (p: FlowchartPath) => (p.forEaches.length ? ` for ${p.forEaches.map((f) => `"${f.list[f.n]}"`).join(" in ")}` : "");
  const line = (p: FlowchartPath, step: FlowchartStep, startedAt: number, rest: Partial<RunRecordStep>) =>
    state.addLine({ step: step.id, ...(p.forEaches.length > 0 && { of: ofOf(p) }), startedAt: iso(startedAt), ...(!rest.waits && { endedAt: iso(o.now()) }), tookIn: [], gaveOut: [], ...rest });
  const stopped = async (p: FlowchartPath, limit: JobLimit): Promise<WalkOutcome> => {
    await state.removePath(p.id);
    o.log(`builder-made employee ${o.key}: run ${run} stopped at its limit, ${limit}`);
    return { outcome: "stopped", limit };
  };

  // Whether the for each at place `i` of `p` gave the next long since: one it was in as it waited, once carried on.
  const gaveTheNext = (p: FlowchartPath, i: number) => p.carriedOn !== undefined && i < p.carriedOn.within;

  // Its path ends here. One a for each gave is over: the for each gives the next. Else, or inside one that gave the next long since, the path is over. True while it walks on.
  async function ends(p: FlowchartPath): Promise<boolean> {
    const inner = p.forEaches.at(-1);
    if (!inner || gaveTheNext(p, p.forEaches.length - 1)) return state.removePath(p.id).then(() => false);
    p.at = inner.forEach;
    return state.setPath(p).then(() => true);
  }
  const goes = async (p: FlowchartPath, to: string | null) => (to === null ? ends(p) : ((p.at = to), state.setPath(p).then(() => true)));
  const wayOf = (step: FlowchartStep, id: string) => step.waysOut.find((w) => w.id === id)!.to;

  async function fails(p: FlowchartPath, step: FlowchartStep, startedAt: number, why: string, tookIn: RunRecordValue[], tries?: number): Promise<boolean> {
    const failedWay = step.waysOut.find((w) => w.id === WAY_OUT.failed);
    const gives = failedWay && "givesWhyItFailed" in step ? step.givesWhyItFailed : undefined;
    const sets: FlowchartValues = gives === undefined ? {} : { [gives]: why.slice(0, MAX_VARIABLE_TEXT_LENGTH) };
    const values = { ...valuesOf(p), ...sets };
    if (gives !== undefined) await setValues(p, values);
    o.log(`builder-made employee ${o.key}: run ${run}: the step "${step.title}"${forWhich(p)} failed${tries ? ` after ${tries} tries` : ""}: ${why}`);
    await line(p, step, startedAt, { tookIn, gaveOut: shown(Object.keys(sets), values), failed: why, ...(failedWay && { wayOut: WAY_OUT.failed }), ...(tries !== undefined && { tries }) });
    return failedWay ? goes(p, failedWay.to) : ends(p);
  }

  async function forEach(p: FlowchartPath, step: ForEachStep, startedAt: number): Promise<boolean> {
    const i = p.forEaches.findIndex((f) => f.forEach === step.id);
    if (i >= 0 && gaveTheNext(p, i)) return state.removePath(p.id).then(() => false);
    if (i >= 0) {
      // Back at it: the one it gave is over.
      p.forEaches = p.forEaches.slice(0, i + 1);
      p.forEaches[i] = { ...p.forEaches[i]!, n: p.forEaches[i]!.n + 1 };
    } else {
      const list = step.list === undefined ? undefined : valuesOf(p)[step.list];
      const tookIn = step.list === undefined ? [] : shown([step.list], valuesOf(p));
      if (step.list === undefined) return fails(p, step, startedAt, `"${step.title}" has no list to go through.`, tookIn);
      if (list === undefined) return fails(p, step, startedAt, `"${step.title}" can't use "${nameOf(step.list)}": no step has set it on this path.`, tookIn);
      if (!Array.isArray(list)) return fails(p, step, startedAt, `"${step.title}" goes through "${nameOf(step.list)}", which isn't a list.`, tookIn);
      // A trial run goes through each list's first `firstOfEachList` alone.
      p.forEaches = [...p.forEaches, { forEach: step.id, n: 0, list: list.slice(0, state.started.firstOfEachList ?? list.length) }];
    }
    const place = p.forEaches.at(-1)!;
    if (place.n < place.list.length) {
      const sets: FlowchartValues = step.each === undefined ? {} : { [step.each]: place.list[place.n]! };
      const values = { ...valuesOf(p), ...sets };
      await setValues(p, values);
      await line(p, step, startedAt, { gaveOut: shown(Object.keys(sets), values), wayOut: WAY_OUT.each });
      return goes(p, wayOf(step, WAY_OUT.each));
    }
    p.forEaches = p.forEaches.slice(0, -1);
    await line(p, step, startedAt, { wayOut: WAY_OUT.done });
    return goes(p, wayOf(step, WAY_OUT.done));
  }

  async function runStep(p: FlowchartPath, step: FlowchartStep, startedAt: number): Promise<boolean | WalkOutcome> {
    const handler = o.handlers[step.kind] as StepHandler | undefined;
    const tried = TRIED.has(step.kind);
    const tries = tried ? (("tries" in step && step.tries) || o.stepTries) : 1;
    const before = valuesOf(p);
    const reads = shown(variablesEachStepReads(step).map((r) => r.variable), before);
    for (let t = 1; ; t++) {
      p.running = { since: startedAt, try: t };
      await state.setPath(p);
      let r: StepResult;
      try {
        r = handler ? await handler({ key: o.key, run, ...(state.started.save !== undefined && { save: state.started.save }), ...(state.started.trial && { trial: true as const }), job, step, variables: before, of: ofOf(p), try: t, deadline, limitAt }) : { failed: `The Isoplan app on this computer can't run a ${step.kind} step yet.` };
      } catch (err) {
        r = { failed: `The Isoplan app on this computer failed while it ran this step: ${(err as Error).message}` };
      }
      // The step stays marked running, so the next start finds it cut short.
      if (closed()) return LEFT;
      tokens += r.tokens ?? 0;
      const tookIn = [...(("tookIn" in r && r.tookIn) || reads), ...(r.alsoTookIn ?? [])];
      delete p.running;
      const triesTaken = tried ? { tries: t } : {};
      if ("limit" in r) {
        await line(p, step, startedAt, { tookIn, failed: `The run reached its limit, ${r.limit}, while this step ran.`, ...triesTaken });
        return stopped(p, r.limit);
      }
      if ("failed" in r) {
        if (t < tries && !limitAt(0)) {
          o.log(`builder-made employee ${o.key}: run ${run}: the step "${step.title}"${forWhich(p)} failed on try ${t}, so it is tried again: ${r.failed}`);
          continue;
        }
        return fails(p, step, startedAt, r.failed, tookIn, tried ? t : undefined);
      }
      if ("waits" in r) {
        const waiting: FlowchartPath = { id: r.waits.id, at: step.id, forEaches: structuredClone(p.forEaches), waits: { since: startedAt, expiresAt: r.waits.expiresAt }, variables: structuredClone(before) };
        await state.setPath(waiting);
        await line(p, step, startedAt, { tookIn, waits: true });
        o.waited?.(waiting);
        return ends(p);
      }
      const values = { ...before, ...r.sets };
      if (r.sets && Object.keys(r.sets).length > 0) await setValues(p, values);
      await line(p, step, startedAt, { tookIn, gaveOut: shown(Object.keys(r.sets ?? {}), values), wayOut: r.wayOut, ...triesTaken, ...(r.onlyShown && { onlyShown: true as const }) });
      return goes(p, wayOf(step, r.wayOut));
    }
  }

  // Walks `p` until it ends, or the run does.
  async function walk(p: FlowchartPath): Promise<WalkOutcome | null> {
    for (;;) {
      if (closed()) return LEFT;
      const limit = limitAt(0);
      if (limit) return stopped(p, limit);
      const step = steps.get(p.at)!;
      const left = forEachesLeftAt(job, step.id);
      const leaves = p.forEaches.findIndex((f) => left.includes(f.forEach));
      if (leaves >= 0) {
        p.forEaches = p.forEaches.slice(0, leaves);
        if (p.carriedOn && leaves < p.carriedOn.within) p.carriedOn = { within: leaves };
      }
      const startedAt = o.now();
      const walksOn = step.kind === "for-each" ? await forEach(p, step, startedAt) : await runStep(p, step, startedAt);
      if (walksOn !== true) return walksOn === false ? null : walksOn;
    }
  }

  for (;;) {
    const p = state.paths().find((x) => !x.waits && (o.path === undefined ? !x.carriedOn : x.id === o.path));
    if (!p) return { outcome: "ran" };
    const ended = await walk(p);
    if (ended) return ended;
  }
}
