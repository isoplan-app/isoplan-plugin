// What waits at a review step of a builder-made employee's run on this computer, and its owner's
// answers (isoplan-app#450; protocol "Employee builder", what waits at a review step):
// - The handler: a path that reaches a review step waits there with its own copy of the variables
//   (flowchart-walker.ts) until its owner answers or its time passes: the step's `waitsForHours`,
//   else runner.json's `reviewWaitsForHours`. Instead the path fails in words, and nothing is sent,
//   when MAX_REVIEWS_WAITING already wait on this computer, when what waits doesn't fit the protocol
//   (longer than one message among others), or when it matches a secret pattern.
// - `employee-review-waiting` goes to the employee's office as the path starts to wait, and again on
//   each link and every REVIEW_SENT_AGAIN_AFTER_MS, until `employee-review-waiting-received` names
//   it; a trial run's says `trial` in place of its save (isoplan-app#451), and the office takes it to
//   the builder page alone. `employee-reviews-still-waiting`, that office's whole list, goes on each link and each change.
// - An answer (`employee-review-answered`) is refused `unknown` when nothing waits here by its id for
//   that office and employee, `not-yours` when another person gave it, and `does-not-fit`, in words,
//   for a way out the step doesn't have, or a change to a variable it doesn't let be changed or that
//   doesn't fit its variable (whyAValueDoesNotFit). Else it is applied: the changes, the answer's
//   label, what was changed and the correction are set on the path's own variables, the review step's
//   second record line is written, and the path carries on straight away from the way out for that
//   answer, walking the save its run started with (`carryOn`). One carried-on path walks at a time
//   per employee; the others queue behind it.
// - Its time passing takes `no-answer` the same way; an answer after that is applied `tooLate`, and
//   one given again after it was applied is answered as the first time. Both are remembered until
//   the runner stops.
// - The start step's hold: while something of `as: "draft"` from an employee's last run waits, no
//   new run of it starts, unless its job's schedule says `startsARunWhileADraftWaits`.
// - What waits is checked against the secret patterns as the text a person reads: its title, and each
//   name, option, value (a list's items each) and answer's label, one by one.
// - At start, each builder-made employee's runs are read for the paths that wait (`load`), before
//   any schedule looks at the hold; time passing is looked at once the employees run (`start`).

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  EmployeeReviewsStillWaitingMessageSchema,
  EmployeeReviewWaitingMessageSchema,
  MAX_DETAIL_LENGTH,
  MAX_REVIEWS_WAITING,
  MAX_VARIABLE_TEXT_LENGTH,
  PROTOCOL_VERSION,
  WAY_OUT,
  whyAValueDoesNotFit,
  type EmployeeId,
  type EmployeeReviewAnswerAppliedMessage,
  type EmployeeReviewAnsweredMessage,
  type EmployeeReviewWaitingMessage,
  type EmployeeReviewWaitingReceivedMessage,
  type FlowchartJob,
  type FlowchartValue,
  type ReviewStep,
  type RunRecordValue,
} from "@isoplan/protocol";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import type { BuilderEmployeeFile } from "./builder-employee-file.js";
import { REFUSAL_HELD } from "./builder-employees.js";
import { readFlowchartRun, type FlowchartPath, type FlowchartRunState, type FlowchartValues } from "./flowchart-run-state.js";
import type { StepHandler, WhichOfEachList } from "./flowchart-step-handlers.js";
import { UNREADABLE } from "./scan.js";

/** How long what waits, sent and not received, waits before it is sent again on the same connection. */
export const REVIEW_SENT_AGAIN_AFTER_MS = 2 * 60000;

export interface FlowchartReviewsOptions {
  /** <claudeDir>/isoplan/employees: each builder-made employee's folder, its runs in runs/. */
  employeesDir: string;
  /** The builder-made employees here, by key. */
  keys: () => string[];
  /** Builder-made employee `key`'s job file, or null when it is gone. */
  employeeOf: (key: string) => Pick<BuilderEmployeeFile, "employee" | "server" | "job"> | null;
  /** The office and the office's id for the employee of the run kept in `runDir`: a trial run's own, else its job file's; null when it is gone. */
  employeeOfRun: (runDir: string) => Pick<BuilderEmployeeFile, "employee" | "server"> | null;
  /** The id of the account this runner says hello as: only its answers are applied. */
  account: string;
  /** runner.json's `employees.reviewWaitsForHours`. */
  reviewWaitsForHours: () => Promise<number>;
  /** Sends one message of the family to office `server` now; false when its link didn't take it. */
  send: (server: string, m: RunnerEmployeeBuilderMessage) => boolean;
  /** Walks path `path` of run `state` of employee `key`, carried on by an answer or its time passing (flowchart-walker.ts with `path`). */
  carryOn: (key: string, state: FlowchartRunState, path: string) => Promise<void>;
  scan: (text: string) => Promise<string | null>;
  /** Reads the run kept in a folder: the same one its walks and its restart hold (builder-employee-runs.ts); absent, readFlowchartRun. */
  readRun?: (dir: string) => Promise<FlowchartRunState | null>;
  log: (text: string) => void;
  now?: () => number;
  /** How often a time passing is looked for and what wasn't received is sent again; every minute in the runner, tests tick by hand. */
  tickMs?: number | null;
}

export interface FlowchartReviews {
  /** Reads what waits in every builder-made employee's runs. */
  load(): Promise<void>;
  /** Starts looking at the time. */
  start(): Promise<void>;
  /** The review step's handler: its path waits, or fails in words. */
  handler: StepHandler<ReviewStep>;
  /** The walker's `waited`: a path of run `state` of employee `key` waits, on disk. */
  waited(key: string, state: FlowchartRunState, p: FlowchartPath): void;
  /** Office `server`'s connection carries the family now. */
  linked(server: string): void;
  received(server: string, m: EmployeeReviewWaitingReceivedMessage): void;
  answered(server: string, m: EmployeeReviewAnsweredMessage): Promise<EmployeeReviewAnswerAppliedMessage>;
  /** Employee `key` changed: once it is gone, nothing of it waits. */
  employeeChanged(key: string): void;
  /** The drafts of employee `key`'s last run, `lastRun`, that hold back its next run: none when its job says `startsARunWhileADraftWaits`. */
  draftsHoldingBackANewRun(key: string, lastRun: string | null): number;
  /** Whether an answer, or a time passing, is carrying a path of employee `key` on: from the moment it is taken until that path's walk is over. */
  carryingOn(key: string): boolean;
  /** Takes `no-answer` where a time passed, and sends again what wasn't received. */
  tick(): Promise<void>;
  /** Settles once every carried-on path is walked. */
  settled(): Promise<void>;
  stop(): void;
}

/** What waits: path `path` of run `state` of employee `key`. */
interface Waiting {
  key: string;
  state: FlowchartRunState;
  path: string;
  sentAt?: number;
  received?: true;
}

const iso = (t: number) => new Date(t).toISOString();
const nameOf = (job: FlowchartJob, variable: string) => job.variables.find((v) => v.id === variable)?.name ?? variable;
const shown = (job: FlowchartJob, variables: readonly string[], values: FlowchartValues): RunRecordValue[] =>
  variables.map((variable) => ({ name: nameOf(job, variable), variable, ...(values[variable] !== undefined && { value: values[variable] }) }));

/** What waits at `step`, as the office is sent it. */
function waitingMessageOf(w: { id: string; employee: EmployeeId; run: string; save?: string; trial?: true; job: FlowchartJob; step: ReviewStep; of: WhichOfEachList; values: Readonly<FlowchartValues>; expiresAt: number }): EmployeeReviewWaitingMessage {
  const { job, step, values } = w;
  return {
    type: "employee-review-waiting",
    v: PROTOCOL_VERSION,
    id: w.id,
    employee: w.employee,
    run: w.run,
    ...(w.trial ? { trial: true as const } : { save: w.save! }),
    step: step.id,
    title: step.title,
    ...(w.of.length > 0 && { of: w.of.map(({ forEach, n }) => ({ forEach, n })) }),
    as: step.as,
    shows: step.shows.map((id) => {
      const variable = job.variables.find((v) => v.id === id);
      return {
        variable: id,
        name: variable?.name ?? id,
        type: variable?.type ?? "text",
        ...(variable?.type === "one-of" && variable.options && { options: variable.options }),
        ...(values[id] !== undefined && { value: values[id] }),
      };
    }),
    canChange: step.canChange,
    waysOut: step.waysOut.filter((x) => x.id !== WAY_OUT.noAnswer).map((x) => ({ id: x.id, label: x.label, ...(step.correctionOn.includes(x.id) && { asksForACorrection: true as const }) })),
    expiresAt: iso(w.expiresAt),
  };
}

/** Each piece of text a person reads in what waits, as they read it: its title, each shown variable's name, options and value (a list's items each), and each answer's label. */
const textsOf = (m: EmployeeReviewWaitingMessage): string[] => [
  m.title,
  ...m.shows.flatMap((x) => [x.name, ...(x.options ?? []), ...(x.value === undefined ? [] : Array.isArray(x.value) ? x.value : [String(x.value)])]),
  ...m.waysOut.map((x) => x.label),
];

/** Each changed variable as it was and as it is, a line each; "" when nothing changed. */
function whatWasChanged(job: FlowchartJob, before: FlowchartValues, changed: [string, FlowchartValue][]): string {
  const as = (v: FlowchartValue | undefined) => (v === undefined ? "not set" : JSON.stringify(v));
  return changed
    .map(([id, value]) => `"${nameOf(job, id)}" was ${as(before[id])} and is now ${as(value)}.`)
    .join("\n")
    .slice(0, MAX_VARIABLE_TEXT_LENGTH);
}

/** Why the answer doesn't fit what waits at `step`, in words, or null. */
function whyTheAnswerDoesNotFit(job: FlowchartJob, step: ReviewStep, m: EmployeeReviewAnsweredMessage): string | null {
  if (!step.waysOut.some((x) => x.id === m.wayOut && x.id !== WAY_OUT.noAnswer)) return `"${step.title}" has no answer "${m.wayOut}".`;
  for (const [id, value] of Object.entries(m.changed ?? {})) {
    const variable = job.variables.find((v) => v.id === id);
    if (!variable || !step.canChange.includes(id)) return `"${step.title}" doesn't let "${nameOf(job, id)}" be changed.`;
    const why = whyAValueDoesNotFit(variable, value);
    if (why) return why;
  }
  return null;
}

export function createFlowchartReviews(o: FlowchartReviewsOptions): FlowchartReviews {
  const now = o.now ?? Date.now;
  const waiting = new Map<string, Waiting>();
  /** Answers applied since the runner started, and those whose time passed first, by id. */
  const over = new Map<string, "applied" | "too-late">();
  const walking = new Map<string, Promise<void>>();
  /** By employee: the paths an answer or a time passing is carrying on now. */
  const carrying = new Map<string, number>();
  let chain: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  const queue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work);
    chain = next.catch(() => {});
    return next;
  };
  const pathOf = (w: Waiting) => w.state.paths().find((p) => p.id === w.path && p.waits);
  const stepOf = (w: Waiting, p: FlowchartPath) => w.state.started.job.steps.find((s) => s.id === p.at) as ReviewStep;
  const serverOf = (w: Waiting) => o.employeeOfRun(w.state.dir)?.server ?? null;

  function sendWaiting(id: string, w: Waiting, again: boolean) {
    const here = o.employeeOfRun(w.state.dir);
    const p = pathOf(w);
    if (stopped || !here || !p?.waits || w.received) return;
    if (w.sentAt !== undefined && !(again && now() - w.sentAt >= REVIEW_SENT_AGAIN_AFTER_MS)) return;
    const { run, save, trial, job } = w.state.started;
    const m = waitingMessageOf({ id, employee: here.employee, run, save, trial, job, step: stepOf(w, p), of: p.forEaches, values: p.variables ?? {}, expiresAt: p.waits.expiresAt });
    if (o.send(here.server, m)) w.sentAt = now();
  }

  function sendStillWaiting(server: string | null) {
    if (stopped || server === null) return;
    const ids = [...waiting].filter(([, w]) => serverOf(w) === server).map(([id]) => id);
    const parsed = EmployeeReviewsStillWaitingMessageSchema.safeParse({ type: "employee-reviews-still-waiting", v: PROTOCOL_VERSION, ids });
    if (!parsed.success) return o.log(`the reviews waiting on this computer don't fit the protocol (${parsed.error.issues[0]!.message}), so their list isn't sent to ${server}`);
    o.send(server, parsed.data);
  }

  // Carries `w`'s path on by `wayOut`, with the owner's changes and correction; its walk queues behind the employee's others.
  async function takeWayOut(id: string, w: Waiting, wayOut: string, changed: Record<string, FlowchartValue>, correction: string | undefined) {
    const p = pathOf(w)!;
    const step = stepOf(w, p);
    const { job } = w.state.started;
    const before = p.variables ?? {};
    const changes = Object.entries(changed).filter(([variable, value]) => JSON.stringify(before[variable]) !== JSON.stringify(value));
    const way = step.waysOut.find((x) => x.id === wayOut)!;
    const sets: FlowchartValues = {
      ...changed,
      ...(step.givesTheAnswer !== undefined && { [step.givesTheAnswer]: way.label }),
      ...(step.givesWhatWasChanged !== undefined && { [step.givesWhatWasChanged]: whatWasChanged(job, before, changes) }),
      ...(step.givesTheCorrection !== undefined && { [step.givesTheCorrection]: step.correctionOn.includes(wayOut) ? (correction ?? "") : "" }),
    };
    const values = { ...before, ...sets };
    carrying.set(w.key, (carrying.get(w.key) ?? 0) + 1);
    const carried = () => (carrying.get(w.key) === 1 ? carrying.delete(w.key) : carrying.set(w.key, carrying.get(w.key)! - 1));
    waiting.delete(id);
    await w.state.addLine({ step: step.id, ...(p.forEaches.length > 0 && { of: p.forEaches.map(({ forEach, n }) => ({ forEach, n })) }), startedAt: iso(p.waits!.since), endedAt: iso(now()), tookIn: [], gaveOut: shown(job, Object.keys(sets), values), wayOut });
    o.log(`builder-made employee ${w.key}: run ${w.state.started.run}: "${step.title}" took ${wayOut === WAY_OUT.noAnswer ? "no answer, as its time passed" : `the answer "${way.label}"`}`);
    if (way.to === null) await w.state.removePath(p.id).finally(carried);
    else {
      await w.state.setPath({ id: p.id, at: way.to, forEaches: p.forEaches, variables: values, carriedOn: { within: p.forEaches.length } });
      const next = (walking.get(w.key) ?? Promise.resolve())
        .then(() => o.carryOn(w.key, w.state, p.id))
        .catch((err: Error) => o.log(`builder-made employee ${w.key}: run ${w.state.started.run}: the path carried on from "${step.title}" failed: ${err.message}`))
        .finally(carried);
      walking.set(w.key, next);
    }
    sendStillWaiting(serverOf(w));
  }

  async function tickNow() {
    for (const [id, w] of [...waiting]) {
      const p = pathOf(w);
      if (!p?.waits || !o.employeeOfRun(w.state.dir)) {
        waiting.delete(id);
        continue;
      }
      if (now() < p.waits.expiresAt) sendWaiting(id, w, true);
      else {
        await takeWayOut(id, w, WAY_OUT.noAnswer, {}, undefined);
        over.set(id, "too-late");
      }
    }
  }

  const tick = () => queue(tickNow);

  const handler: StepHandler<ReviewStep> = async (c) => {
    const here = o.employeeOfRun(path.join(o.employeesDir, c.key, c.trial ? "trial-runs" : "runs", c.run));
    if (!here) return { failed: "This employee is no longer on this computer, so nothing can wait for its owner." };
    if (waiting.size >= MAX_REVIEWS_WAITING) return { failed: `${MAX_REVIEWS_WAITING} reviews already wait for their owners on this computer, so this one can't wait too.` };
    const expiresAt = now() + (c.step.waitsForHours ?? (await o.reviewWaitsForHours())) * 3600000;
    const m = waitingMessageOf({ id: randomUUID(), employee: here.employee, run: c.run, save: c.save, trial: c.trial, job: c.job, step: c.step, of: c.of, values: c.variables, expiresAt });
    const parsed = EmployeeReviewWaitingMessageSchema.safeParse(m);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      return { failed: `What "${c.step.title}" shows doesn't fit in a message to the office (${[...issue.path.map(String), issue.message].join(": ")}), so nothing was sent.` };
    }
    let hit: string | null = null;
    for (const text of textsOf(m)) if ((hit = await o.scan(text))) break;
    if (hit === UNREADABLE) return { failed: `The secret patterns on this computer can't be read, so what "${c.step.title}" shows wasn't sent.` };
    if (hit) return { failed: `What "${c.step.title}" shows matched the secret pattern ${hit}, so nothing was sent.` };
    return { waits: { id: m.id, expiresAt } };
  };

  return {
    async load() {
      for (const key of o.keys()) {
        const runs = path.join(o.employeesDir, key, "runs");
        for (const run of await fs.promises.readdir(runs).catch(() => [] as string[])) {
          const state = await (o.readRun ?? ((dir) => readFlowchartRun(dir, o.log)))(path.join(runs, run));
          for (const p of state?.paths() ?? []) if (p.waits) waiting.set(p.id, { key, state: state!, path: p.id });
        }
      }
    },
    async start() {
      if (o.tickMs !== null) {
        timer = setInterval(() => void tick(), o.tickMs ?? 60000);
        timer.unref?.();
      }
      await tick();
    },
    handler,
    waited(key, state, p) {
      waiting.set(p.id, { key, state, path: p.id });
      sendWaiting(p.id, waiting.get(p.id)!, false);
      sendStillWaiting(o.employeeOfRun(state.dir)?.server ?? null);
    },
    linked(server) {
      for (const [id, w] of waiting) {
        if (serverOf(w) !== server) continue;
        delete w.sentAt;
        sendWaiting(id, w, false);
      }
      sendStillWaiting(server);
    },
    received(server, m) {
      const w = waiting.get(m.id);
      if (!w || serverOf(w) !== server) return;
      w.received = true;
      if (m.refused) o.log(`builder-made employee ${w.key}: ${server} didn't keep what waits for its owner in run ${w.state.started.run} (${m.refused}), so it waits on this computer alone until its time passes`);
    },
    answered: (server, m) =>
      queue(async () => {
        const base: EmployeeReviewAnswerAppliedMessage = { type: "employee-review-answer-applied", v: PROTOCOL_VERSION, id: m.id, employee: m.employee };
        const done = over.get(m.id);
        if (done) return { ...base, ...(done === "too-late" && { tooLate: true as const }) };
        const w = waiting.get(m.id);
        const here = w && o.employeeOfRun(w.state.dir);
        const p = w && pathOf(w);
        if (!w || !p || !here || here.server !== server || here.employee !== m.employee) return { ...base, refused: "unknown" as const };
        if (m.by.id !== o.account) return { ...base, refused: "not-yours" as const };
        const why = whyTheAnswerDoesNotFit(w.state.started.job, stepOf(w, p), m);
        if (why) {
          o.log(`builder-made employee ${w.key}: an answer to what waits in run ${w.state.started.run} doesn't fit: ${why}`);
          const hit = await o.scan(why);
          return { ...base, refused: "does-not-fit" as const, says: hit ? REFUSAL_HELD : why.slice(0, MAX_DETAIL_LENGTH) };
        }
        await takeWayOut(m.id, w, m.wayOut, m.changed ?? {}, m.correction);
        over.set(m.id, "applied");
        return base;
      }),
    employeeChanged(key) {
      if (o.employeeOf(key)) return;
      for (const [id, w] of [...waiting]) if (w.key === key) waiting.delete(id);
    },
    draftsHoldingBackANewRun(key, lastRun) {
      if (lastRun === null || o.employeeOf(key)?.job.schedule.startsARunWhileADraftWaits) return 0;
      return [...waiting.values()].filter((w) => {
        const p = pathOf(w);
        return w.key === key && w.state.started.run === lastRun && p !== undefined && stepOf(w, p).as === "draft";
      }).length;
    },
    carryingOn: (key) => carrying.has(key),
    tick,
    settled: async () => void (await Promise.all(walking.values())),
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
    },
  };
}
