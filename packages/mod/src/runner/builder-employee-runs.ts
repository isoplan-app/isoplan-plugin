// Each builder-made employee's trunk, schedule and runs on this computer (isoplan-app#450), one per
// job file the registry holds (builder-employees.ts), kept in employees/<key>/.
// - Its trunk is employee.ts's, given builder-employee-trunk.ts's view of its job file: it grounds in
//   its own folder, and a new generation grounds before a run when its view says its job changed.
//   Its read clones of the repos its AI steps name are made from this computer's checkouts of them
//   (`checkoutOf`), and brought up to date as each run starts.
// - Its schedule is employee-runs.ts's, as a card-made employee's: one run at a time, the missed-run
//   window, the day's minutes. A run is under way while any of its paths walks, so no run starts
//   while a path carried on after an answer still walks. No run starts while it is off, nor while
//   something of `as: "draft"` from its last run waits at a review step, unless its job says
//   otherwise (the start step's hold): what waits is read before any schedule looks.
//   A run is never tried again whole, since its steps may have sent something; each step has its own
//   tries.
// - A run starts with the save its job file holds then (flowchart-run-state.ts) and walks it to its
//   end (flowchart-walker.ts), its AI and tool steps forks of the trunk. What waits at its review steps
//   is flowchart-step-review.ts's; a path an answer or its time passing carries on walks at once, one
//   at a time per employee.
// - At start, each run the runner stopped during is resumed or ended (flowchart-restart.ts): the one
//   runs.json names as running walks on as that run's end, and each path carried on after an answer
//   walks on by itself. A tool only reads when the protocol says so of a built-in, or this computer's
//   list of connected tools (connected-tools-here.ts) says so.
// - Run now (`employee-run-now`, isoplan-app#451) starts a run at once, on or off, as a run on its
//   schedule starts, and is answered `employee-run-started` with its id. It is refused `not-yours`
//   for anyone but this runner's person, `no-job-here` for an employee of that office this computer
//   has no job file of, `run-under-way` while a run of it is under way (a path carried on included),
//   and `cannot-run` with the check's first problem, with this computer's connected tools, or while
//   its trunk isn't grounded for its job as saved (asking starts the grounding that is due). A
//   scheduled time that comes due during it waits for it, as during any run.
// - The record of each run (flowchart-run-record.ts) is cut from its lines as they are added, piece
//   0 as it starts and the last with how it ended; a run that never started is recorded alone, unless
//   it was missed while the employee was off. Each office's link takes what is kept for it.
// - A trial run (`employee-trial-run`, flowchart-trial-run.ts) is under way as a run is: no run starts
//   while one walks, and none starts while a run is under way. Its steps fork the employee's own trunk
//   when that is grounded for the job it tries, else a trunk of its own, made in its folder.
// - One object holds each run, for its walks, its restart, its review steps and its record alike.
// - An employee about to be removed is stopped first, its run under way ended and its trunk's
//   transcripts deleted; one whose job changed has its trunk and schedule told.
// - Its get, set, remove and feedback steps, and its AI steps reading what they learned, ask its
//   storage on its office (employee-storage-client.ts), through that office's link.

import fs from "node:fs";
import path from "node:path";
import { checkFlowchartJob, JOB_BUILT_IN_TOOLS, JobScheduleSchema, MAX_DETAIL_LENGTH, PROTOCOL_VERSION, type ConnectedTool, type EmployeeId, type EmployeeRunNowMessage, type EmployeeRunStartedMessage, type EmployeeTrialRunMessage, type FlowchartJob, type Job } from "@isoplan/protocol";
import type { RunGit } from "../handoff/git.js";
import type { BuilderEmployees } from "./builder-employees.js";
import { trunkJobOfBuilderEmployee } from "./builder-employee-trunk.js";
import { openLedger, type Ledger } from "./caps.js";
import type { Spawn, Track } from "./claude.js";
import { dayTokensSpent, type RunOutcome } from "./employee-run.js";
import { createEmployeeRuns, type EmployeeRuns } from "./employee-runs.js";
import { createEmployeeStorageClient, type EmployeeStorageClient } from "./employee-storage-client.js";
import type { EmployeeTools } from "./employee-tools.js";
import { createEmployeeTrunk, type EmployeeSettings, type EmployeeTrunk, type TrunkJob } from "./employee.js";
import { createHealthLog } from "./expert-health.js";
import { restartFlowchartRun } from "./flowchart-restart.js";
import { createFlowchartRunRecords, type FlowchartRunRecords, type RunEnded } from "./flowchart-run-record.js";
import { flowchartRunDir, readFlowchartRun, startFlowchartRun, type FlowchartRunState } from "./flowchart-run-state.js";
import type { StepForkDeps } from "./flowchart-step-fork.js";
import { flowchartStepHandlers, type StepHandlers } from "./flowchart-step-handlers.js";
import { createFlowchartReviews, type FlowchartReviews } from "./flowchart-step-review.js";
import { createFlowchartTrialRuns, type TrialRunForks } from "./flowchart-trial-run.js";
import { flowchartLimitsOf, walkFlowchartRun, type WalkOutcome } from "./flowchart-walker.js";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import type { CheckBeforeItLeaves } from "./what-was-learned-before-it-leaves.js";
import { createWhatWasLearnedForOneExpert, type WhatWasLearnedBinding } from "./what-was-learned-for-one-expert.js";

/** A builder-made employee has no expert record, so what its trunk learned is tied to none. */
const NO_RECORD: WhatWasLearnedBinding = { tied: () => [], held: () => undefined, servers: [], catchUp: () => "cannot", waiting: () => {} };
const RUNNER_STOPPED = "the runner stopped during the run";
/** What Run now is refused with while an employee with a job file here isn't running: its schedule can't be read, or it is still starting. */
const NOT_RUNNING_HERE = "It doesn't run on this computer just now; the runner log there says why.";
/** What Run now is refused with while its trunk isn't grounded for its job as saved: a new employee, or one whose job changed. */
const GETTING_READY = "It is still getting ready on this computer: try again in a few minutes.";

/** Why a trunk failed, as the office is told it (ADR 0015, as employee-ties.ts tells it): fixed words, never its detail, which the runner and health logs keep. */
const trunkFailureShown = (st: { why: "clone" | "other"; shown?: string }) => (st.why === "clone" ? "its own clone of a repo couldn't be made or fetched on this computer" : (st.shown ?? "its grounding failed; this computer's health log for it says why"));

export interface BuilderEmployeeRunsOptions {
  employees: Pick<BuilderEmployees, "all" | "get" | "dir" | "onChange" | "onRemoving" | "whyNotThisKey">;
  /** <claudeDir>/isoplan/employees. */
  employeesDir: string;
  logsDir: string;
  projectsDir: string;
  appDir: string;
  binary: () => Promise<string | null>;
  settings: () => Promise<EmployeeSettings>;
  git: RunGit;
  gitTimeoutMs: () => Promise<number>;
  /** This computer's checkout of repo `repo` (its id), as office `server` takes it: what a read clone of it is made from; null when it has none. */
  checkoutOf: (server: string, repo: string) => Promise<string | null>;
  /** Whether a read clone may be cloned from an origin that isn't on the wire: tests' local origins. */
  cloneFrom?: (remote: string) => boolean;
  tools: Pick<EmployeeTools, "open">;
  /** The id of the account this runner says hello as: only its answers at review steps are applied. */
  account: string;
  /** Whether experts are switched on here; on when absent. */
  expertsEnabled?: boolean;
  /** An expert's subject on this computer, for a trunk's grounding. */
  expertSubject: (expert: string) => string;
  /** A question to one of a step's experts, from run `run` of employee `key` of office `server`, answered by `deadline`: its words. */
  ask: (server: string, key: string, run: string, expert: string, question: string, deadline: number) => Promise<string>;
  /** The tools connected on this computer as last read, or null before the first read. */
  connectedTools: () => readonly ConnectedTool[] | null;
  /** Sends one message of the family to office `server` now; false when its link didn't take it. */
  send: (server: string, m: RunnerEmployeeBuilderMessage) => boolean;
  scan: (text: string) => Promise<string | null>;
  /** The secret and personal-data check, for what a feedback step learned before it goes to the office. */
  check: (thing: { text: string; files: { path: string }[] }) => Promise<CheckBeforeItLeaves>;
  spawn?: Spawn;
  env?: Record<string, string | undefined>;
  track?: Track;
  log: (text: string) => void;
  now?: () => number;
  minuteMs?: number;
  /** Every minute in the runner; null in tests, which tick by hand. */
  tickMs?: number | null;
}

/** One builder-made employee running here. */
export interface BuilderEmployeeRunning {
  key: string;
  trunk: EmployeeTrunk;
  runs: EmployeeRuns;
}

export interface BuilderEmployeeRuns {
  /** Starts each employee the registry holds, resuming or ending what the runner stopped during. */
  start(): Promise<void>;
  /** What waits at review steps: each office's link (builder-employee-link.ts) takes it. */
  reviews: FlowchartReviews;
  /** The record of each run, kept until its office has it: each office's link takes it. */
  records: FlowchartRunRecords;
  /** Its runs' requests to their employee's storage: each office's link hands it the answers. */
  storage: EmployeeStorageClient;
  get(key: string): BuilderEmployeeRunning | null;
  /** Office `server`'s Run now: the run started, or refused. */
  runNow(server: string, m: EmployeeRunNowMessage): Promise<EmployeeRunStartedMessage>;
  /** Office `server`'s trial run: started, or refused. */
  trialRun(server: string, m: EmployeeTrialRunMessage): Promise<EmployeeRunStartedMessage>;
  /** Office `server`'s builder-made employees on this computer: the trial runs of every other one of that office go. */
  trialRunsListed(server: string, employees: readonly EmployeeId[]): Promise<void>;
  /** Each schedule looked at, and each review step's time. */
  tick(): Promise<void>;
  /** Settles once no run, and no path carried on, walks. */
  settled(): Promise<void>;
  /** Some builder-made employee is here: the runner stays up for its runs and its review steps' time. */
  any(): boolean;
  idle(): boolean;
  close(): void;
}

interface Running extends BuilderEmployeeRunning {
  ledger: Ledger;
  handlers: StepHandlers;
  /** Its runs as read at start, by run id, once each was resumed or ended. */
  restarted: Promise<Map<string, FlowchartRunState>>;
  /** Paths carried on after an answer, one at a time. */
  carrying: Promise<void>;
  /** How many of those walk, or wait to: while any does, a run of it is under way. */
  carried: number;
  /** It stops: its walks leave their runs as they are. */
  stopping: boolean;
}

/** A flowchart job's schedule as employee-runs.ts reads one, or null when it doesn't parse. */
function scheduleOf(job: FlowchartJob): Pick<Job, "schedule" | "missedRunWindowMinutes"> | null {
  const { every, at, on, timeZone, missedRunWindowMinutes } = job.schedule;
  const schedule = JobScheduleSchema.safeParse({ every, at, ...(on !== undefined && { on }), ...(timeZone !== undefined && { timeZone }) });
  return schedule.success ? { schedule: schedule.data, ...(missedRunWindowMinutes !== undefined && { missedRunWindowMinutes }) } : null;
}

const iso = (t: number) => new Date(t).toISOString();

const outcomeOf = (w: WalkOutcome, startedAt: number): RunOutcome =>
  w.outcome === "ran" ? { outcome: "ran", drafts: 0, heldBySecretCheck: 0, startedAt } : w.outcome === "stopped" ? { outcome: "stopped", limit: w.limit, drafts: 0, heldBySecretCheck: 0, startedAt } : { outcome: "failed", why: RUNNER_STOPPED, drafts: 0, heldBySecretCheck: 0, startedAt };

export function createBuilderEmployeeRuns(o: BuilderEmployeeRunsOptions): BuilderEmployeeRuns {
  const now = o.now ?? Date.now;
  const running = new Map<string, Running>();
  const opened = new Map<string, Promise<FlowchartRunState | null>>();
  const chains = new Map<string, Promise<void>>();
  let walking = 0;
  let closed = false;

  const log = (key: string, text: string) => o.log(`builder-made employee ${key}: ${text}`);
  // The employees with a job file here, and those with a trial run kept here.
  const keys = () => [...new Set([...o.employees.all().map((e) => e.key), ...trials.keys()])];
  const employeeOf = (key: string) => o.employees.get(key)?.file ?? trials.employeeOf(key);
  // The employee of the run kept in `runDir`: a trial run's from its own trial.json, never by its key, which another office may hold by now; a run's from its job file.
  const employeeOfRun = (runDir: string) => (path.basename(path.dirname(runDir)) === "trial-runs" ? trials.employeeOfRun(runDir) : (o.employees.get(path.basename(path.dirname(path.dirname(runDir))))?.file ?? null));
  const records = createFlowchartRunRecords({
    employeesDir: o.employeesDir,
    keys,
    employeeOf,
    employeeOfRun,
    recordPieceSeconds: async () => (await o.settings()).employees.recordPieceSeconds,
    send: o.send,
    scan: o.scan,
    log: o.log,
  });
  const storage = createEmployeeStorageClient({
    employeesDir: o.employeesDir,
    employeeOfRun,
    storageWaitSeconds: async () => (await o.settings()).employees.storageWaitSeconds,
    send: o.send,
    scan: o.scan,
    check: o.check,
    log: o.log,
  });
  const readRun = (dir: string) => opened.get(dir) ?? (opened.set(dir, readFlowchartRun(dir, o.log, records.lineAdded)), opened.get(dir)!);
  // How a walk that didn't leave its run for the next start ended, as the run's record says it.
  const endedOf = (w: Exclude<WalkOutcome, { outcome: "left" }>): RunEnded => ({ at: iso(now()), how: w.outcome, ...(w.outcome === "stopped" && { limit: w.limit }) });
  const toolOnlyReads = (name: string) => (JOB_BUILT_IN_TOOLS as readonly string[]).includes(name) || !!o.connectedTools()?.some((t) => t.name === name && t.onlyReads);
  const queue = (key: string, work: () => Promise<void>) => {
    const next = (chains.get(key) ?? Promise.resolve()).then(work).catch((err: Error) => log(key, err.message));
    chains.set(key, next);
    return next;
  };

  const reviews: FlowchartReviews = createFlowchartReviews({
    employeesDir: o.employeesDir,
    keys,
    employeeOf,
    employeeOfRun,
    account: o.account,
    reviewWaitsForHours: async () => (await o.settings()).employees.reviewWaitsForHours,
    send: o.send,
    carryOn: (key, state, p) => (state.started.trial ? trials.carryOn(key, state, p) : carryOn(key, state, p)),
    scan: o.scan,
    readRun,
    log: o.log,
    ...(o.now && { now: o.now }),
    ...(o.tickMs !== undefined && { tickMs: o.tickMs }),
  });

  // A run of `key` that isn't a trial run is under way: its own walks, or a path carried on, or about to be.
  const runUnderWay = (key: string) => {
    const r = running.get(key);
    return !!r && (r.runs.running() || r.carried > 0 || reviews.carryingOn(key));
  };

  const trials = createFlowchartTrialRuns({
    employeesDir: o.employeesDir,
    projectsDir: o.projectsDir,
    account: o.account,
    connectedTools: o.connectedTools,
    toolOnlyReads,
    storage,
    whyNotThisKey: (server, employee, key) => o.employees.whyNotThisKey(server, employee, key),
    runUnderWay,
    forks: trialRunForks,
    reviews: { handler: (c) => reviews.handler(c), waited: (key, state, p) => reviews.waited(key, state, p) },
    records,
    settings: o.settings,
    dayMinutes: (key) => running.get(key)?.runs.dayMinutes() ?? 0,
    log: o.log,
    ...(o.now && { now: o.now }),
  });

  // Walks run `state` of `r`: every path of its own, or only path `p`, one carried on.
  async function walk(r: Running, state: FlowchartRunState, p?: string, runsClosed: () => boolean = () => false): Promise<WalkOutcome> {
    walking++;
    try {
      const s = await o.settings();
      return await walkFlowchartRun({
        key: r.key,
        state,
        handlers: r.handlers,
        stepTries: s.employees.stepTries,
        limits: flowchartLimitsOf(state.started.job, s.employees),
        dayMinutesSpent: r.runs.dayMinutes(),
        dayTokensSpent: dayTokensSpent(r.ledger, now(), s),
        closed: () => closed || r.stopping || runsClosed(),
        ...(p !== undefined && { path: p }),
        waited: (x) => reviews.waited(r.key, state, x),
        now,
        log: o.log,
      });
    } finally {
      walking--;
    }
  }

  function carryOn(key: string, state: FlowchartRunState, p: string): Promise<void> {
    const r = running.get(key);
    if (!r) return (log(key, `a path of run ${state.started.run} can't carry on: it doesn't run on this computer now`), Promise.resolve());
    r.carried++;
    r.carrying = r.carrying
      .then(async () => void (await walk(r, state, p)))
      .catch((err: Error) => log(key, `a path of run ${state.started.run} failed as it carried on: ${err.message}`))
      .finally(() => void r.carried--);
    return r.carrying;
  }

  // Each run of `r` read from disk, its paths cut short resumed or ended, and each path carried on that didn't wait walked on.
  async function restart(r: Running): Promise<Map<string, FlowchartRunState>> {
    const runs = new Map<string, FlowchartRunState>();
    const dir = path.join(o.employees.dir(r.key), "runs");
    for (const name of await fs.promises.readdir(dir).catch(() => [] as string[])) {
      const state = await readRun(path.join(dir, name));
      if (!state) continue;
      runs.set(state.started.run, state);
      await restartFlowchartRun(state, toolOnlyReads, now, o.log);
      // Lines added before the runner stopped and not yet in a piece.
      records.lineAdded(state);
      for (const p of state.paths()) if (p.carriedOn && !p.waits) void carryOn(r.key, state, p.id);
    }
    return runs;
  }

  // A trunk of employee `key` of office `server()`, in folder `dir`, of the job `job` gives for a model.
  async function trunkIn(key: string, server: () => string, dir: string, job: (model: string) => TrunkJob, ledger: Ledger, onChange: () => void = () => {}): Promise<EmployeeTrunk> {
    const whatWasLearned = createWhatWasLearnedForOneExpert({ dir, log: (t) => log(key, t) });
    whatWasLearned.bind(NO_RECORD);
    await whatWasLearned.load();
    // Its trunk's model, runner.json's stepModels.ai as the trunk last read its settings: its view is read at once.
    let model = (await o.settings()).employees.stepModels.ai;
    return createEmployeeTrunk({
      key,
      job: () => job(model),
      dir,
      read: path.join(dir, "read"),
      health: createHealthLog(path.join(o.logsDir, `employee-${key}.log`), o.now),
      projectsDir: o.projectsDir,
      appDir: o.appDir,
      binary: o.binary,
      settings: async () => {
        const s = await o.settings();
        model = s.employees.stepModels.ai;
        return s;
      },
      git: o.git,
      gitTimeoutMs: o.gitTimeoutMs,
      checkoutOf: (repo) => o.checkoutOf(server(), repo),
      ...(o.cloneFrom && { cloneFrom: o.cloneFrom }),
      ...(o.spawn && { spawn: o.spawn }),
      ...(o.env && { env: o.env }),
      ...(o.track && { track: o.track }),
      log: o.log,
      onChange,
      onTrunk: () => {},
      whatWasLearned,
      tools: o.tools,
      experts: () => job(model).experts.map((expert) => ({ key: expert, subject: o.expertSubject(expert) })),
      ledger,
      ...(o.now && { now: o.now }),
      ...(o.minuteMs && { minuteMs: o.minuteMs }),
    });
  }

  const forksOf = (trunk: EmployeeTrunk, dir: string, server: string, key: string): StepForkDeps => ({ ...(o.expertsEnabled !== undefined && { expertsEnabled: o.expertsEnabled }), trunk, dir, appDir: o.appDir, settings: o.settings, ask: (run, expert, question, deadline) => o.ask(server, key, run, expert, question, deadline), now });

  // A trial run's forks: of the employee's own trunk when it runs here and is grounded for the job tried as it is, else of a trunk of the trial run's own.
  async function trialRunForks(server: string, key: string, job: FlowchartJob, dir: string): Promise<TrialRunForks> {
    const r = running.get(key);
    const here = o.employees.get(key);
    const model = (await o.settings()).employees.stepModels.ai;
    const employeeDir = o.employees.dir(key);
    if (r && here && r.trunk.state().state === "ready" && trunkJobOfBuilderEmployee({ job }, employeeDir, model).fingerprint === trunkJobOfBuilderEmployee(here.file, employeeDir, model).fingerprint) {
      return { deps: forksOf(r.trunk, employeeDir, server, key), ledger: r.ledger, ready: async () => null, done: async () => {}, close: () => {} };
    }
    const ledger = await openLedger(path.join(dir, "ledger.json"));
    let looked = () => {};
    const trunk = await trunkIn(key, () => server, dir, (m) => trunkJobOfBuilderEmployee({ job }, dir, m), ledger, () => looked());
    await trunk.start();
    return {
      deps: forksOf(trunk, dir, server, key),
      ledger,
      ready: () =>
        new Promise((resolve) => {
          looked = () => {
            const st = trunk.state();
            if (st.state === "ready") resolve(null);
            else if (st.state === "failed") {
              log(key, `the trunk of trial run ${path.basename(dir)} failed: ${st.detail}`);
              resolve(trunkFailureShown(st));
            }
          };
          looked();
        }),
      async done() {
        trunk.stop();
        await trunk.remove();
      },
      close: () => trunk.close(),
    };
  }

  async function startEmployee(key: string) {
    const here = o.employees.get(key)!;
    const file = () => o.employees.get(key)?.file ?? here.file;
    const dir = o.employees.dir(key);
    const ledger = await openLedger(path.join(dir, "ledger.json"));
    const trunk = await trunkIn(key, () => file().server, dir, (model) => trunkJobOfBuilderEmployee(file(), dir, model), ledger);
    const handlers = flowchartStepHandlers({ ...forksOf(trunk, dir, file().server, key), ask: (run, expert, question, deadline) => o.ask(file().server, key, run, expert, question, deadline) }, (c) => reviews.handler(c), storage);
    let r: Running;
    // The run it started last, however long ago: its drafts that still wait hold back the next.
    let lastRun: string | null = null;
    const runs = createEmployeeRuns({
      dir,
      file: () => ({ job: scheduleOf(file().job)! }),
      // Not while a path carried on walks, or an answer is about to carry one on: that run is still under way.
      ready: async () => !closed && file().on && r.carried === 0 && !reviews.carryingOn(key) && !trials.underWay(key) && (await trunk.readyForARun()),
      waiting: () => reviews.draftsHoldingBackANewRun(key, lastRun),
      draftsPerRun: async () => 0,
      // A run is never tried again whole.
      tryAgainAfterMinutes: async () => Infinity,
      run: async (run, scheduledFor, runsClosed, by) => {
        lastRun = run;
        const f = file();
        const asked = now();
        let state: FlowchartRunState | null = null;
        try {
          const stale = await trunk.refresh();
          if (stale) log(key, `its repos' read clones couldn't be brought up to date, so its steps read them as they are: ${stale}`);
          const startedAt = now();
          state = await startFlowchartRun(flowchartRunDir(dir, run), { run, save: f.save, scheduledFor, startedAt, by, job: f.job }, o.log, records.lineAdded);
          opened.set(state.dir, Promise.resolve(state));
          void records.started(state);
          const w = await walk(r, state, undefined, runsClosed);
          if (w.outcome !== "left") await records.ended(state, endedOf(w));
          return outcomeOf(w, startedAt);
        } catch (err) {
          const ended: RunEnded = { at: iso(now()), how: "failed", why: `the runner failed: ${(err as Error).message}` };
          if (state) await records.ended(state, ended);
          else await records.alone(key, { run, save: f.save, ...(by === "schedule" && { scheduledFor: iso(scheduledFor) }), started: { at: iso(asked), by }, ended });
          throw err;
        }
      },
      endLeftover: async (run) => {
        const state = (await r.restarted).get(run);
        if (!state) return { drafts: 0, heldBySecretCheck: 0, why: `${RUNNER_STOPPED}, and its folder is gone` };
        log(key, `its run ${run} was under way when the runner stopped, so it walks on from where it was`);
        const w = await walk(r, state);
        if (w.outcome !== "left") await records.ended(state, endedOf(w));
        const { outcome, limit, why } = outcomeOf(w, state.started.startedAt);
        return { drafts: 0, heldBySecretCheck: 0, outcome, ...(limit && { limit }), ...(why && { why }) };
      },
      // A time missed while it is off is no run of it.
      neverStarted: (run, scheduledFor, how, at, nextRunAt) => {
        if (file().on) void records.alone(key, { run, save: file().save, scheduledFor: iso(scheduledFor), ended: { at: iso(at), how, nextRunAt: iso(nextRunAt) } });
      },
      scan: o.scan,
      ...(o.now && { now: o.now }),
      log: (t) => log(key, t),
      onChange: () => {},
      ...(o.tickMs !== undefined && { tickMs: o.tickMs }),
    });
    r = { key, trunk, runs, ledger, handlers, restarted: Promise.resolve(new Map()), carrying: Promise.resolve(), carried: 0, stopping: false };
    running.set(key, r);
    await trunk.start();
    r.restarted = restart(r);
    const restarted = [...(await r.restarted).values()];
    lastRun = restarted.reduce<FlowchartRunState | null>((newest, s) => (!newest || s.started.startedAt > newest.started.startedAt ? s : newest), null)?.started.run ?? null;
    await runs.start();
  }

  // Its walks left as they are and its processes ended; `removed`, its trunks' transcripts deleted too.
  async function stopEmployee(key: string, removed: boolean) {
    const r = running.get(key);
    if (!r) return;
    running.delete(key);
    r.stopping = true;
    r.runs.close();
    r.trunk.stop();
    await Promise.all([r.runs.settled(), r.carrying]);
    if (removed) await r.trunk.remove();
    await r.runs.written();
    for (const dir of [...opened.keys()]) if (dir.startsWith(o.employees.dir(key) + path.sep)) opened.delete(dir);
  }

  // What the registry holds of `key` now.
  async function changed(key: string) {
    if (closed) return;
    const here = o.employees.get(key);
    const r = running.get(key);
    reviews.employeeChanged(key);
    records.employeeChanged(key);
    if (!here) return stopEmployee(key, true);
    if (!scheduleOf(here.file.job)) {
      log(key, "its job's schedule can't be read, so it doesn't run");
      return stopEmployee(key, false);
    }
    if (!r) return startEmployee(key);
    r.trunk.update();
    await r.runs.jobChanged();
  }

  o.employees.onChange((key) => void queue(key, () => changed(key)));
  o.employees.onRemoving((key) =>
    queue(key, async () => {
      await trials.removing(key);
      await stopEmployee(key, true);
    }),
  );

  return {
    async start() {
      // The trial runs kept, so their record is read too; what waits, read before any schedule looks at the start step's hold; the record kept, before any run adds to it.
      await trials.load();
      await reviews.load();
      await records.load();
      await trials.endLeftovers();
      for (const e of o.employees.all()) await queue(e.key, () => changed(e.key));
      await reviews.start();
    },
    reviews,
    records,
    storage,
    get: (key) => running.get(key) ?? null,
    async runNow(server, m) {
      const answer = (more: { run: string } | { refused: "not-yours" | "no-job-here" | "run-under-way" } | { refused: "cannot-run"; says: string }): EmployeeRunStartedMessage => ({ type: "employee-run-started", v: PROTOCOL_VERSION, id: m.id, employee: m.employee, ...more });
      if (m.by.id !== o.account) return answer({ refused: "not-yours" });
      const here = o.employees.all().find((e) => e.file.server === server && e.file.employee === m.employee);
      if (!here) return answer({ refused: "no-job-here" });
      const r = running.get(here.key);
      if (runUnderWay(here.key) || trials.underWay(here.key)) return answer({ refused: "run-under-way" });
      const why = checkFlowchartJob(here.file.job, o.connectedTools() ?? undefined)[0]?.says ?? (r ? null : NOT_RUNNING_HERE);
      if (why) return answer({ refused: "cannot-run", says: why.slice(0, MAX_DETAIL_LENGTH) });
      // Its trunk grounded for its job as saved, off or on: asking starts a grounding that is due.
      if (!(await r!.trunk.readyForARun())) {
        const st = r!.trunk.state();
        if (st.state === "failed") log(here.key, `Run now refused: its trunk failed: ${st.detail}`);
        return answer({ refused: "cannot-run", says: (st.state === "failed" ? `Its steps can't run on this computer: ${trunkFailureShown(st)}` : GETTING_READY).slice(0, MAX_DETAIL_LENGTH) });
      }
      const run = r!.runs.startNow();
      if (run === null) return r!.runs.running() ? answer({ refused: "run-under-way" }) : answer({ refused: "cannot-run", says: NOT_RUNNING_HERE });
      log(here.key, `its run ${run} started now, as ${server} asked for its owner${here.file.on ? "" : ", while it is off"}`);
      return answer({ run });
    },
    trialRun: (server, m) => trials.start(server, m),
    trialRunsListed: (server, employees) => trials.listed(server, employees),
    async tick() {
      await Promise.all([...running.values()].map((r) => r.runs.tick()));
      await reviews.tick();
      await trials.tick();
    },
    async settled() {
      await Promise.all([...running.values()].flatMap((r) => [r.runs.settled(), r.carrying]));
      await trials.settled();
      await reviews.settled();
      await records.settled();
    },
    any: () => o.employees.all().length > 0 || trials.keys().length > 0,
    idle: () => walking === 0 && [...running.values()].every((r) => r.trunk.idle() && !r.runs.running()) && trials.keys().every((key) => !trials.underWay(key)),
    close() {
      closed = true;
      trials.close();
      reviews.stop();
      records.stop();
      for (const r of running.values()) {
        r.trunk.close();
        r.runs.close();
      }
    },
  };
}
