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
// - One object holds each run, for its walks, its restart and its review steps alike.
// - An employee about to be removed is stopped first, its run under way ended and its trunk's
//   transcripts deleted; one whose job changed has its trunk and schedule told.

import fs from "node:fs";
import path from "node:path";
import { JOB_BUILT_IN_TOOLS, JobScheduleSchema, type ConnectedTool, type FlowchartJob, type Job } from "@isoplan/protocol";
import type { RunGit } from "../handoff/git.js";
import type { BuilderEmployees } from "./builder-employees.js";
import { trunkJobOfBuilderEmployee } from "./builder-employee-trunk.js";
import { openLedger, type Ledger } from "./caps.js";
import type { Spawn, Track } from "./claude.js";
import { dayTokensSpent, type RunOutcome } from "./employee-run.js";
import { createEmployeeRuns, type EmployeeRuns } from "./employee-runs.js";
import type { EmployeeTools } from "./employee-tools.js";
import { createEmployeeTrunk, type EmployeeSettings, type EmployeeTrunk } from "./employee.js";
import { createHealthLog } from "./expert-health.js";
import { restartFlowchartRun } from "./flowchart-restart.js";
import { flowchartRunDir, readFlowchartRun, startFlowchartRun, type FlowchartRunState } from "./flowchart-run-state.js";
import { flowchartStepHandlers, type StepHandlers } from "./flowchart-step-handlers.js";
import { createFlowchartReviews, type FlowchartReviews } from "./flowchart-step-review.js";
import { flowchartLimitsOf, walkFlowchartRun, type WalkOutcome } from "./flowchart-walker.js";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { createWhatWasLearnedForOneExpert, type WhatWasLearnedBinding } from "./what-was-learned-for-one-expert.js";

/** A builder-made employee has no expert record, so what its trunk learned is tied to none. */
const NO_RECORD: WhatWasLearnedBinding = { tied: () => [], held: () => undefined, servers: [], catchUp: () => "cannot", waiting: () => {} };
const RUNNER_STOPPED = "the runner stopped during the run";

export interface BuilderEmployeeRunsOptions {
  employees: Pick<BuilderEmployees, "all" | "get" | "dir" | "onChange" | "onRemoving">;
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
  /** An expert's subject on this computer, for a trunk's grounding. */
  expertSubject: (expert: string) => string;
  /** A question to one of a step's experts, from run `run` of employee `key` of office `server`, answered by `deadline`: its words. */
  ask: (server: string, key: string, run: string, expert: string, question: string, deadline: number) => Promise<string>;
  /** The tools connected on this computer as last read, or null before the first read. */
  connectedTools: () => readonly ConnectedTool[] | null;
  /** Sends one message of the family to office `server` now; false when its link didn't take it. */
  send: (server: string, m: RunnerEmployeeBuilderMessage) => boolean;
  scan: (text: string) => Promise<string | null>;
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
  get(key: string): BuilderEmployeeRunning | null;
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
  const readRun = (dir: string) => opened.get(dir) ?? (opened.set(dir, readFlowchartRun(dir, o.log)), opened.get(dir)!);
  const toolOnlyReads = (name: string) => (JOB_BUILT_IN_TOOLS as readonly string[]).includes(name) || !!o.connectedTools()?.some((t) => t.name === name && t.onlyReads);
  const queue = (key: string, work: () => Promise<void>) => {
    const next = (chains.get(key) ?? Promise.resolve()).then(work).catch((err: Error) => log(key, err.message));
    chains.set(key, next);
    return next;
  };

  const reviews: FlowchartReviews = createFlowchartReviews({
    employeesDir: o.employeesDir,
    keys: () => o.employees.all().map((e) => e.key),
    employeeOf: (key) => o.employees.get(key)?.file ?? null,
    account: o.account,
    reviewWaitsForHours: async () => (await o.settings()).employees.reviewWaitsForHours,
    send: o.send,
    carryOn: (key, state, p) => carryOn(key, state, p),
    scan: o.scan,
    readRun,
    log: o.log,
    ...(o.now && { now: o.now }),
    ...(o.tickMs !== undefined && { tickMs: o.tickMs }),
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
      for (const p of state.paths()) if (p.carriedOn && !p.waits) void carryOn(r.key, state, p.id);
    }
    return runs;
  }

  async function startEmployee(key: string) {
    const here = o.employees.get(key)!;
    const file = () => o.employees.get(key)?.file ?? here.file;
    const dir = o.employees.dir(key);
    const ledger = await openLedger(path.join(dir, "ledger.json"));
    const whatWasLearned = createWhatWasLearnedForOneExpert({ dir, log: (t) => log(key, t) });
    whatWasLearned.bind(NO_RECORD);
    await whatWasLearned.load();
    // Its trunk's model, runner.json's stepModels.ai as the trunk last read its settings: its view is read at once.
    let model = (await o.settings()).employees.stepModels.ai;
    const trunk = createEmployeeTrunk({
      key,
      job: () => trunkJobOfBuilderEmployee(file(), dir, model),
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
      checkoutOf: (repo) => o.checkoutOf(file().server, repo),
      ...(o.cloneFrom && { cloneFrom: o.cloneFrom }),
      ...(o.spawn && { spawn: o.spawn }),
      ...(o.env && { env: o.env }),
      ...(o.track && { track: o.track }),
      log: o.log,
      onChange: () => {},
      onTrunk: () => {},
      whatWasLearned,
      tools: o.tools,
      experts: () => trunkJobOfBuilderEmployee(file(), dir, model).experts.map((expert) => ({ key: expert, subject: o.expertSubject(expert) })),
      ledger,
      ...(o.now && { now: o.now }),
      ...(o.minuteMs && { minuteMs: o.minuteMs }),
    });
    const handlers = flowchartStepHandlers({ trunk, dir, appDir: o.appDir, settings: o.settings, ask: (run, expert, question, deadline) => o.ask(file().server, key, run, expert, question, deadline), now }, (c) => reviews.handler(c));
    let r: Running;
    // The run it started last, however long ago: its drafts that still wait hold back the next.
    let lastRun: string | null = null;
    const runs = createEmployeeRuns({
      dir,
      file: () => ({ job: scheduleOf(file().job)! }),
      // Not while a path carried on walks, or an answer is about to carry one on: that run is still under way.
      ready: async () => !closed && file().on && r.carried === 0 && !reviews.carryingOn(key) && (await trunk.readyForARun()),
      waiting: () => reviews.draftsHoldingBackANewRun(key, lastRun),
      draftsPerRun: async () => 0,
      // A run is never tried again whole.
      tryAgainAfterMinutes: async () => Infinity,
      run: async (run, scheduledFor, runsClosed) => {
        lastRun = run;
        const stale = await trunk.refresh();
        if (stale) log(key, `its repos' read clones couldn't be brought up to date, so its steps read them as they are: ${stale}`);
        const startedAt = now();
        const f = file();
        const state = await startFlowchartRun(flowchartRunDir(dir, run), { run, save: f.save, scheduledFor, startedAt, job: f.job }, o.log);
        opened.set(state.dir, Promise.resolve(state));
        return outcomeOf(await walk(r, state, undefined, runsClosed), startedAt);
      },
      endLeftover: async (run) => {
        const state = (await r.restarted).get(run);
        if (!state) return { drafts: 0, heldBySecretCheck: 0, why: `${RUNNER_STOPPED}, and its folder is gone` };
        log(key, `its run ${run} was under way when the runner stopped, so it walks on from where it was`);
        const { outcome, limit, why } = outcomeOf(await walk(r, state), state.started.startedAt);
        return { drafts: 0, heldBySecretCheck: 0, outcome, ...(limit && { limit }), ...(why && { why }) };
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
  o.employees.onRemoving((key) => queue(key, () => stopEmployee(key, true)));

  return {
    async start() {
      // What waits, read before any schedule looks at the start step's hold.
      await reviews.load();
      for (const e of o.employees.all()) await queue(e.key, () => changed(e.key));
      await reviews.start();
    },
    reviews,
    get: (key) => running.get(key) ?? null,
    async tick() {
      await Promise.all([...running.values()].map((r) => r.runs.tick()));
      await reviews.tick();
    },
    async settled() {
      await Promise.all([...running.values()].flatMap((r) => [r.runs.settled(), r.carrying]));
      await reviews.settled();
    },
    any: () => o.employees.all().length > 0,
    idle: () => walking === 0 && [...running.values()].every((r) => r.trunk.idle() && !r.runs.running()),
    close() {
      closed = true;
      reviews.stop();
      for (const r of running.values()) {
        r.trunk.close();
        r.runs.close();
      }
    },
  };
}
