// Trial runs of builder-made employees on this computer (isoplan-app#451; CONTEXT.md: Trial run;
// protocol `employee-trial-run`): a run of its person's unsaved changes, which the office sends with
// the message, that sends and changes nothing outside.
// - Refused `not-yours` for anyone but this runner's person; `cannot-run`, in words, when its key is
//   another's here (an expert's, a card-made employee's, another builder-made employee's, a trial run
//   of another employee kept here), or this computer holds the employee under another key, or the
//   check finds a problem with this computer's connected tools;
//   `run-under-way` while a run of it, trial or real,
//   is under way (a path carried on included). Else it is answered at once with its `run`, the id the
//   office made, and walks in the background. While it walks, no run of the employee starts: a
//   scheduled time that comes due waits, as during any run.
// - It needs no job file: it runs in employees/<key>/trial-runs/<run>/, made here, with trial.json
//   naming its office and employee, beside its run's files (flowchart-run-state.ts). What its set and
//   remove steps would have stored is kept there too (employee-storage-client.ts); its feedback steps
//   change what a step learned on the office for real.
// - Its steps are forks of a trunk (`forks`): the employee's own when it runs here, is grounded and
//   is grounded for this job as it is; else a trunk of the trial run's own in its folder, grounded
//   first and removed with its transcripts when the trial run is over.
// - Each AI and tool step does as `stepsInTrialRun` says (flowchart-step-only-show.ts); each for each
//   goes through its list's first `firstOfEachList` (flowchart-walker.ts); a review step's path waits,
//   sent to the office with `trial` (flowchart-step-review.ts), and an answer carries it on here.
// - Its record goes to the office as a real run's does, its pieces marked `trial`
//   (flowchart-run-record.ts).
// - Its folder is removed once it has ended, nothing of it waits at a review step, and the office has
//   every piece of its record; or as its employee is removed, or isn't listed any more by its office,
//   a never-saved one's included.
// - A trial run the runner stopped during isn't walked on: at start it ends `failed`, what waited at
//   its review steps with it, and its folder goes as above.

import fs from "node:fs";
import path from "node:path";
import { checkFlowchartJob, MAX_DETAIL_LENGTH, PROTOCOL_VERSION, type ConnectedTool, type EmployeeId, type EmployeeRunStartedMessage, type EmployeeTrialRunMessage, type FlowchartJob, type ReviewStep } from "@isoplan/protocol";
import type { BuilderEmployeeFile } from "./builder-employee-file.js";
import type { Ledger } from "./caps.js";
import { dayTokensSpent } from "./employee-run.js";
import { removeTrunkTranscripts, type EmployeeSettings } from "./employee.js";
import type { EmployeeStorageClient } from "./employee-storage-client.js";
import { readJson, writeJson } from "./expert-state.js";
import type { FlowchartRunRecords, RunEnded } from "./flowchart-run-record.js";
import { readFlowchartRun, startFlowchartRun, type FlowchartPath, type FlowchartRunState } from "./flowchart-run-state.js";
import type { StepForkDeps } from "./flowchart-step-fork.js";
import type { StepHandler, StepHandlers } from "./flowchart-step-handlers.js";
import { trialRunStepHandlers } from "./flowchart-step-only-show.js";
import { flowchartLimitsOf, walkFlowchartRun, type WalkOutcome } from "./flowchart-walker.js";

/** Why a trial run ended when the runner stopped during it. */
export const TRIAL_RUN_STOPPED = "The Isoplan app stopped during the trial run: try it again.";

/** The forks a trial run's AI and tool steps are, of one trunk. */
export interface TrialRunForks {
  deps: StepForkDeps;
  /** Where its usage goes, and the day's tokens are read from. */
  ledger: Ledger;
  /** Settles once its trunk is grounded: null, or why it couldn't be. */
  ready(): Promise<string | null>;
  /** The trial run is over: a trunk of its own stops and goes, with its transcripts. */
  done(): Promise<void>;
  /** The runner stops. */
  close(): void;
}

export interface FlowchartTrialRunsOptions {
  /** <claudeDir>/isoplan/employees. */
  employeesDir: string;
  projectsDir: string;
  /** The id of the account this runner says hello as: only its person starts a trial run. */
  account: string;
  /** The tools connected on this computer as last read, or null before the first read. */
  connectedTools: () => readonly ConnectedTool[] | null;
  /** Whether a tool only reads: a built-in of JOB_BUILT_IN_TOOLS, or one this computer's list marks so. */
  toolOnlyReads: (name: string) => boolean;
  /** Its get steps ask the employee's storage; its set and remove steps keep what they would have done here. */
  storage: EmployeeStorageClient;
  /** Why office `server`'s employee `employee` can't be key `key` here, in words, or null (builder-employees.ts). */
  whyNotThisKey: (server: string, employee: EmployeeId, key: string) => Promise<string | null>;
  /** Whether a run of employee `key` that isn't a trial run is under way, a path carried on included. */
  runUnderWay: (key: string) => boolean;
  /** The forks a trial run of `job` of employee `key` of office `server` walks, its folder `dir`. */
  forks: (server: string, key: string, job: FlowchartJob, dir: string) => Promise<TrialRunForks>;
  reviews: { handler: StepHandler<ReviewStep>; waited(key: string, state: FlowchartRunState, p: FlowchartPath): void };
  records: Pick<FlowchartRunRecords, "started" | "ended" | "cutLinesLeft" | "lineAdded" | "keeps" | "forget">;
  settings: () => Promise<EmployeeSettings>;
  /** The minutes employee `key`'s runs took in the last 24 hours. */
  dayMinutes: (key: string) => number;
  log: (text: string) => void;
  now?: () => number;
}

export interface FlowchartTrialRuns {
  /** Reads every trial run kept here, before what waits and the record are read. */
  load(): Promise<void>;
  /** Ends each trial run the runner stopped during. */
  endLeftovers(): Promise<void>;
  /** Office `server`'s trial run: started, or refused. */
  start(server: string, m: EmployeeTrialRunMessage): Promise<EmployeeRunStartedMessage>;
  /** Whether a trial run of employee `key` walks, a path carried on included. */
  underWay(key: string): boolean;
  /** A trial run of employee `key` is kept here: its office, the office's id for it, and the job it tries. */
  employeeOf(key: string): Pick<BuilderEmployeeFile, "employee" | "server" | "job"> | null;
  /** The trial run kept in `dir`: its office and the office's id for its employee, as its trial.json names them; null for any other folder. */
  employeeOfRun(dir: string): Pick<BuilderEmployeeFile, "employee" | "server"> | null;
  /** The employees a trial run is kept here for, by key. */
  keys(): string[];
  /** Walks path `p` of trial run `state`, carried on by an answer or its time passing. */
  carryOn(key: string, state: FlowchartRunState, p: string): Promise<void>;
  /** Office `server`'s builder-made employees on this computer: the trial runs of every other one of that office go. */
  listed(server: string, employees: readonly EmployeeId[]): Promise<void>;
  /** Employee `key` is about to be removed: its trial runs stop and go. */
  removing(key: string): Promise<void>;
  /** Removes each trial run that is over. */
  tick(): Promise<void>;
  /** Settles once no trial run walks. */
  settled(): Promise<void>;
  close(): void;
}

/** employees/<key>/trial-runs/<run>/trial.json. */
interface TrialFile {
  version: 1;
  server: string;
  employee: EmployeeId;
}

interface Trial {
  key: string;
  dir: string;
  server: string;
  employee: EmployeeId;
  job: FlowchartJob;
  state: FlowchartRunState | null;
  forks: TrialRunForks | null;
  handlers: StepHandlers | null;
  /** Its own walk, and each path carried on after it, one at a time. */
  walks: Promise<void>;
  /** How many of those walk, or wait to. */
  walking: number;
  ended: boolean;
  stopping: boolean;
}

const iso = (t: number) => new Date(t).toISOString();

export const trialRunsDir = (employeeDir: string) => path.join(employeeDir, "trial-runs");

export function createFlowchartTrialRuns(o: FlowchartTrialRunsOptions): FlowchartTrialRuns {
  const now = o.now ?? Date.now;
  const trials = new Map<string, Trial>();
  let starting: Promise<unknown> = Promise.resolve();
  let closed = false;

  const log = (key: string, text: string) => o.log(`builder-made employee ${key}: ${text}`);
  const ofKey = (key: string) => [...trials.values()].filter((t) => t.key === key);
  const endedOf = (w: Exclude<WalkOutcome, { outcome: "left" }>): RunEnded => ({ at: iso(now()), how: w.outcome, ...(w.outcome === "stopped" && { limit: w.limit }) });

  // Walks trial `t`: its own paths, or only path `p`, one carried on.
  async function walk(t: Trial, p?: string): Promise<WalkOutcome> {
    const s = await o.settings();
    return walkFlowchartRun({
      key: t.key,
      state: t.state!,
      handlers: t.handlers!,
      stepTries: s.employees.stepTries,
      limits: flowchartLimitsOf(t.job, s.employees),
      dayMinutesSpent: o.dayMinutes(t.key),
      dayTokensSpent: dayTokensSpent(t.forks!.ledger, now(), s),
      closed: () => closed || t.stopping,
      ...(p !== undefined && { path: p }),
      waited: (x) => o.reviews.waited(t.key, t.state!, x),
      now,
      log: o.log,
    });
  }

  // Runs `work` as the next of trial `t`'s walks.
  function walkNext(t: Trial, work: () => Promise<void>): Promise<void> {
    t.walking++;
    t.walks = t.walks
      .then(work)
      .catch((err: Error) => log(t.key, `trial run ${path.basename(t.dir)} failed: ${err.message}`))
      .finally(() => {
        t.walking--;
        return tidy(t);
      });
    return t.walks;
  }

  async function go(t: Trial, m: EmployeeTrialRunMessage) {
    try {
      const startedAt = now();
      const state = await startFlowchartRun(t.dir, { run: m.id, trial: true, firstOfEachList: m.firstOfEachList, scheduledFor: startedAt, startedAt, by: "person", job: m.job }, o.log, o.records.lineAdded);
      t.state = state;
      void o.records.started(state);
      t.forks = await o.forks(t.server, t.key, m.job, t.dir);
      const why = await t.forks.ready();
      if (closed || t.stopping) return;
      if (why) {
        log(t.key, `trial run ${m.id} can't run: its trunk couldn't be grounded: ${why}`);
        await state.removePath(m.id);
        return end(t, { at: iso(now()), how: "failed", why: `Its steps couldn't run: ${why}` });
      }
      t.handlers = trialRunStepHandlers(t.forks.deps, o.reviews.handler, o.storage, m.stepsInTrialRun, o.toolOnlyReads);
      const w = await walk(t);
      if (w.outcome !== "left") await end(t, endedOf(w));
    } catch (err) {
      if (t.state) await end(t, { at: iso(now()), how: "failed", why: `the runner failed: ${(err as Error).message}` });
      else t.ended = true;
      throw err;
    }
  }

  async function end(t: Trial, ended: RunEnded) {
    t.ended = true;
    await o.records.ended(t.state!, ended);
  }

  const over = (t: Trial) => trials.has(t.dir) && t.walking === 0 && t.ended && (t.state?.paths().length ?? 0) === 0;

  // Its folder goes once it is over: ended, nothing of it waits or walks, and the office has its record,
  // the lines a path carried on after its end added included.
  async function tidy(t: Trial) {
    if (!over(t)) return;
    if (t.state) await o.records.cutLinesLeft(t.state);
    if (over(t) && !o.records.keeps(t.dir)) await remove(t);
  }

  // Stops trial `t` and removes it, its folder and its own trunk with it.
  async function remove(t: Trial) {
    trials.delete(t.dir);
    t.stopping = true;
    // Called from its last walk's end, nothing walks; else what walks leaves its run as it is first.
    if (t.walking > 0) await t.walks;
    await t.state?.written();
    if (t.forks) await t.forks.done();
    else await removeTrunkTranscripts(t.dir, o.projectsDir).catch(() => {});
    o.records.forget(t.dir);
    await fs.promises.rm(t.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((err: Error) => log(t.key, `couldn't remove trial run ${path.basename(t.dir)}: ${err.message}`));
    // The trial runs' folder and the employee's, once empty: a never-saved employee's leaves nothing.
    const employeeDir = path.dirname(path.dirname(t.dir));
    for (const dir of [trialRunsDir(employeeDir), employeeDir]) await fs.promises.rmdir(dir).catch(() => {});
  }

  const answer = (m: EmployeeTrialRunMessage, more: { run: string } | { refused: "not-yours" | "run-under-way" } | { refused: "cannot-run"; says: string }): EmployeeRunStartedMessage => ({
    type: "employee-run-started",
    v: PROTOCOL_VERSION,
    id: m.id,
    employee: m.employee,
    ...more,
  });

  async function start(server: string, m: EmployeeTrialRunMessage): Promise<EmployeeRunStartedMessage> {
    if (m.by.id !== o.account) return answer(m, { refused: "not-yours" });
    const why = (await o.whyNotThisKey(server, m.employee, m.key)) ?? checkFlowchartJob(m.job, o.connectedTools() ?? undefined)[0]?.says ?? null;
    if (why) return answer(m, { refused: "cannot-run", says: why.slice(0, MAX_DETAIL_LENGTH) });
    const dir = path.join(trialRunsDir(path.join(o.employeesDir, m.key)), m.id);
    if (trials.has(dir)) return answer(m, { run: m.id });
    if (o.runUnderWay(m.key) || ofKey(m.key).some((t) => t.walking > 0)) return answer(m, { refused: "run-under-way" });
    const t: Trial = { key: m.key, dir, server, employee: m.employee, job: m.job, state: null, forks: null, handlers: null, walks: Promise.resolve(), walking: 0, ended: false, stopping: false };
    trials.set(dir, t);
    await writeJson(path.join(dir, "trial.json"), { version: 1, server, employee: m.employee } satisfies TrialFile);
    log(m.key, `trial run ${m.id} started, as ${server} asked for its owner`);
    void walkNext(t, () => go(t, m));
    return answer(m, { run: m.id });
  }

  return {
    async load() {
      for (const key of await fs.promises.readdir(o.employeesDir).catch(() => [] as string[])) {
        const runs = trialRunsDir(path.join(o.employeesDir, key));
        for (const run of await fs.promises.readdir(runs).catch(() => [] as string[])) {
          const dir = path.join(runs, run);
          const file = (await readJson(path.join(dir, "trial.json"))) as TrialFile | null;
          const state = file?.version === 1 ? await readFlowchartRun(dir, o.log, o.records.lineAdded) : null;
          if (!file || !state) {
            await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
            continue;
          }
          trials.set(dir, { key, dir, server: file.server, employee: file.employee, job: state.started.job, state, forks: null, handlers: null, walks: Promise.resolve(), walking: 0, ended: false, stopping: false });
        }
      }
    },
    async endLeftovers() {
      for (const t of [...trials.values()]) {
        const state = t.state!;
        if (state.paths().length > 0) log(t.key, `trial run ${state.started.run} was under way when the runner stopped, so it ends`);
        for (const p of state.paths()) await state.removePath(p.id);
        // Its lines added before the runner stopped are cut with its end; one that ended keeps the end it had.
        await end(t, { at: iso(now()), how: "failed", why: TRIAL_RUN_STOPPED });
        await tidy(t);
      }
    },
    start: (server, m) => {
      // One at a time, so two asks at once can't both start.
      const next = starting.then(() => start(server, m));
      starting = next.catch(() => {});
      return next;
    },
    underWay: (key) => ofKey(key).some((t) => t.walking > 0),
    employeeOf(key) {
      const t = ofKey(key).at(-1);
      return t ? { employee: t.employee, server: t.server, job: t.job } : null;
    },
    employeeOfRun(dir) {
      const t = trials.get(dir);
      return t ? { employee: t.employee, server: t.server } : null;
    },
    keys: () => [...new Set([...trials.values()].map((t) => t.key))],
    carryOn(key, state, p) {
      const t = trials.get(state.dir);
      if (!t?.handlers) return (log(key, `a path of trial run ${state.started.run} can't carry on: it isn't walked on this computer now`), Promise.resolve());
      return walkNext(t, async () => void (await walk(t, p)));
    },
    async listed(server, employees) {
      for (const t of [...trials.values()]) {
        if (t.server !== server || employees.includes(t.employee)) continue;
        log(t.key, `${server} no longer lists it on this computer, so its trial run ${path.basename(t.dir)} goes`);
        await remove(t);
      }
    },
    async removing(key) {
      for (const t of ofKey(key)) await remove(t);
    },
    async tick() {
      for (const t of [...trials.values()]) await tidy(t);
    },
    settled: async () => void (await Promise.all([...trials.values()].map((t) => t.walks))),
    close() {
      closed = true;
      for (const t of trials.values()) t.forks?.close();
    },
  };
}
