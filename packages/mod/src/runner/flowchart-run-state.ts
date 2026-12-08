// One run of a builder-made employee's job on this computer (isoplan-app#450), kept on disk in
// employees/<key>/runs/<run>/ so a restart can resume it or end it, and a path that waits at a
// review step can carry on days later:
// - run.json: the save it walks, written once as it starts. A run walks the job as it was then.
// - variables.json: the run's variables.
// - paths.json: each path: the step it is at, whether that step is running, its place in each for
//   each, and, once it waits at a review step, its own copy of the variables, since when it waits
//   and when its time passes; and whether an answer, or its time passing, carried it on.
// - record.json: its record lines so far, as the walker makes them. Values are cut and secret-checked
//   before a piece of the record leaves (isoplan-app#451).
// Each file is written whole with writeJson, through one chain per file, in the order of the changes.

import path from "node:path";
import type { EmployeeSaveId, FlowchartJob, FlowchartValue, RunRecordStep } from "@isoplan/protocol";
import { readJson, writeJson } from "./expert-state.js";

export type FlowchartValues = Record<string, FlowchartValue>;

/** What a run walks, fixed as it starts. */
export interface FlowchartRunStarted {
  version: 1;
  run: string;
  save: EmployeeSaveId;
  scheduledFor: number;
  startedAt: number;
  job: FlowchartJob;
}

/** A path's place in one for each: which one it was given (`n`, from 0), of the list as it was when the for each began. */
export interface ForEachPlace {
  forEach: string;
  n: number;
  list: string[];
}

export interface FlowchartPath {
  id: string;
  /** The step it is at: the next it runs, or the one running. */
  at: string;
  /** Its places, outermost first. */
  forEaches: ForEachPlace[];
  /** While its step runs: since when, and which try. */
  running?: { since: number; try: number };
  /** It waits at the review step it is at, by its id (flowchart-step-review.ts): since when, and when its time passes. */
  waits?: { since: number; expiresAt: number };
  /** Its own copy of the variables, once it waits; absent: the run's. */
  variables?: FlowchartValues;
  /**
   * An answer, or its time passing, carried it on from a review step: it walks alone. `within`: how
   * many of its places, outermost first, it held then. Each of those for eaches gave the next long
   * since, so it is over where it ends inside one or comes back to one; a for each it enters after
   * gives each one in turn and goes on by `done`, as for any path.
   */
  carriedOn?: { within: number };
}

export interface FlowchartRunState {
  readonly dir: string;
  readonly started: FlowchartRunStarted;
  variables(): FlowchartValues;
  paths(): FlowchartPath[];
  lines(): RunRecordStep[];
  setVariables(values: FlowchartValues): Promise<void>;
  /** Adds the path, or replaces the one with its id. */
  setPath(p: FlowchartPath): Promise<void>;
  removePath(id: string): Promise<void>;
  addLine(line: RunRecordStep): Promise<void>;
  written(): Promise<void>;
}

/** Run `run`'s folder, in its employee's folder. */
export const flowchartRunDir = (employeeDir: string, run: string) => path.join(employeeDir, "runs", run);

function stateOf(dir: string, started: FlowchartRunStarted, now: { variables: FlowchartValues; paths: FlowchartPath[]; lines: RunRecordStep[] }, log: (text: string) => void): FlowchartRunState {
  const chains = new Map<string, Promise<void>>();
  const write = (name: string, value: unknown) => {
    const copy = structuredClone(value);
    const next = (chains.get(name) ?? Promise.resolve()).then(() => writeJson(path.join(dir, name), copy)).catch((err: Error) => log(`couldn't write ${name} of run ${started.run}: ${err.message}`));
    chains.set(name, next);
    return next;
  };
  const writePaths = () => write("paths.json", { paths: now.paths });
  return {
    dir,
    started,
    variables: () => now.variables,
    paths: () => now.paths,
    lines: () => now.lines,
    setVariables(values) {
      now.variables = values;
      return write("variables.json", { values });
    },
    setPath(p) {
      const i = now.paths.findIndex((x) => x.id === p.id);
      now.paths = i < 0 ? [...now.paths, p] : now.paths.map((x, j) => (j === i ? p : x));
      return writePaths();
    },
    removePath(id) {
      now.paths = now.paths.filter((x) => x.id !== id);
      return writePaths();
    },
    addLine(line) {
      now.lines = [...now.lines, line];
      return write("record.json", { lines: now.lines });
    },
    written: async () => void (await Promise.all(chains.values())),
  };
}

/** Starts run `started.run` in `dir`: one path, at the job's start step, with no variables set. */
export async function startFlowchartRun(dir: string, started: Omit<FlowchartRunStarted, "version">, log: (text: string) => void): Promise<FlowchartRunState> {
  const fixed: FlowchartRunStarted = { version: 1, ...started };
  const start = fixed.job.steps.find((s) => s.kind === "start")!;
  await writeJson(path.join(dir, "run.json"), fixed);
  await writeJson(path.join(dir, "record.json"), { lines: [] });
  const state = stateOf(dir, fixed, { variables: {}, paths: [], lines: [] }, log);
  await Promise.all([state.setVariables({}), state.setPath({ id: started.run, at: start.id, forEaches: [] })]);
  return state;
}

/** The run kept in `dir`, or null when it has no run.json this runner wrote. */
export async function readFlowchartRun(dir: string, log: (text: string) => void): Promise<FlowchartRunState | null> {
  const started = (await readJson(path.join(dir, "run.json"))) as FlowchartRunStarted | null;
  if (started?.version !== 1) return null;
  const variables = ((await readJson(path.join(dir, "variables.json"))) as { values?: FlowchartValues } | null)?.values ?? {};
  const paths = ((await readJson(path.join(dir, "paths.json"))) as { paths?: FlowchartPath[] } | null)?.paths ?? [];
  const lines = ((await readJson(path.join(dir, "record.json"))) as { lines?: RunRecordStep[] } | null)?.lines ?? [];
  return stateOf(dir, started, { variables, paths, lines }, log);
}
