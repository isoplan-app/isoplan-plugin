// The employees on this computer (isoplan-app#341): one per job file in
// ~/.claude/isoplan/employees/<key>.json (employee-file.ts), each run in employees/<key>/ with its
// health log at ~/.claude/isoplan/logs/employee-<key>.log, and one per folder there whose
// expert-records.json ties it to a record but whose job file is gone.
//
// - Each has its trunk (employee.ts), its drafts here (employee-drafts-here.ts), its runs
//   (employee-runs.ts, employee-run.ts), its ledger, and its record of what it learned
//   (what-was-learned-for-one-expert.ts, #366's), made over its folder and bound as experts.ts binds
//   its own.
// - Its owner's rejections and the drafts they changed before approving them are learned from on the
//   minute's tick (`learn`). An approved draft whose job says what happens after approval is finished
//   by a fork of its trunk (`finish`), one at a time, prompts/employee-after-approval.md giving it the
//   draft as approved; its outcome, finished or failed with why (secret-checked), is the draft's to
//   send to the office (employee-link.ts).
// - The folder is watched as the experts' is (expert-files.ts). A file that doesn't parse is logged
//   to runner.log and the employee's health log, and one already running keeps running. A key an
//   expert file or instance file here has doesn't run, and its listing says that, not that its job
//   file is gone. A job file of `version: 2` is an employee's made in the employee builder, and is
//   left to that registry without a log line (builder-employee-file.ts).
// - A job file removed by hand stops its runs on this computer and nothing else: its folder, its
//   record and its drafts stay, decisions still apply, and its listing says `jobFileGone`; put back,
//   it carries on. Deleting it for good is the floor's (`remove`): its run under way ends first, then
//   its trunks' transcripts, clones and folder go.
// - Its trunks are known to `isEmployeeSession`, so none is ever reported; `anyTied` keeps the
//   runner up between runs.

import fs from "node:fs";
import path from "node:path";
import type { EmployeeDraftDecidedMessage, EmployeeRunsMessage } from "@isoplan/protocol";
import { openLedger, type Ledger } from "./caps.js";
import { isBuilderEmployeeFileText } from "./builder-employee-file.js";
import type { Spawn, Track } from "./claude.js";
import { createEmployeeDraftsHere, type DecisionApplied, type EmployeeDraftsHere, type KeptDraft, type RunAnswer } from "./employee-drafts-here.js";
import { WHY_HELD } from "./employee-runs.js";
import { parseEmployeeFile, type EmployeeFile } from "./employee-file.js";
import { dayTokensSpent, endOfRun, limitsOf, runOnce, type EmployeeRunDeps } from "./employee-run.js";
import { createEmployeeRuns, type EmployeeRuns } from "./employee-runs.js";
import type { EmployeeTools } from "./employee-tools.js";
import { createEmployeeTrunk, loadEmployeePrompt, removeTrunkTranscripts, trunkJobOfCardMadeFile, type Correction, type EmployeeSettings, type EmployeeTrunk, type TrunkState } from "./employee.js";
import { inside } from "./expert-claude.js";
import { watchExpertFiles, type ExpertFiles } from "./expert-files.js";
import { createHealthLog, type HealthLog } from "./expert-health.js";
import type { RunGit } from "../handoff/git.js";
import { fill } from "./prompts.js";
import { createWhatWasLearnedForOneExpert, type WhatWasLearnedBinding, type WhatWasLearnedForOneExpert } from "./what-was-learned-for-one-expert.js";

type Row = EmployeeRunsMessage["employees"][number];

export interface EmployeesOptions {
  /** <claudeDir>/isoplan/employees: the job files, and each employee's folder. */
  employeesDir: string;
  /** runner.json's `clonesFolder`, where a new employee's read clone goes; "" for its folder. */
  clonesFolder?: string;
  logsDir: string;
  projectsDir: string;
  appDir: string;
  binary: () => Promise<string | null>;
  settings: () => Promise<EmployeeSettings>;
  scan: (text: string) => Promise<string | null>;
  git: RunGit;
  gitTimeoutMs: () => Promise<number>;
  tools: Pick<EmployeeTools, "open">;
  /** This runner's person. */
  account: { id: string; name: string };
  /** Whether an expert file or instance file here has the key. */
  expertHasKey: (key: string) => boolean;
  /** The job's experts, as the directory of its record's office has them. */
  expertsOf: (key: string) => { key: string; subject: string }[];
  /** Teaches the expert `expert` on this computer from rejected drafts and its answers in their runs: `waiting` while it can't now (no instance ready, its day's tokens spent). */
  teach?: (expert: string, corrections: { correction: string; draftText: string; answers: RunAnswer[] }[]) => Promise<"learned" | "none" | "failed" | "waiting">;
  /** A run's question to one of the job's experts. */
  ask: (key: string, run: string, expert: string, question: string, deadline: number) => Promise<{ text: string; answer?: RunAnswer }>;
  spawn?: Spawn;
  env?: Record<string, string | undefined>;
  track?: Track;
  log: (text: string) => void;
  now?: () => number;
  lookMs?: number;
  minuteMs?: number;
  /** Every minute in the runner; null in tests, which tick by hand. */
  tickMs?: number | null;
  /** Whether its read clone may be cloned from an address that isn't on the wire: tests' local origins. */
  cloneFrom?: (remote: string) => boolean;
}

/** One employee on this computer. */
export interface EmployeeHere {
  key: string;
  /** Its job file; null once it is gone from this computer. */
  file: EmployeeFile | null;
  /** The project its record names, once it is tied to one. */
  project: string | null;
  trunk: EmployeeTrunk | null;
  runs: EmployeeRuns | null;
  drafts: EmployeeDraftsHere;
  ledger: Ledger;
  health: HealthLog;
}

export interface Employees {
  /** Settles once every job file and folder is read; groundings run in the background. */
  start(): Promise<void>;
  all(): EmployeeHere[];
  get(key: string): EmployeeHere | null;
  /** The listing's facts of one employee: its trunk's state and its row but its key and record. */
  stateOf(key: string): TrunkState | null;
  rowOf(key: string): Omit<Row, "key" | "expertRecordId"> | null;
  /** Whether its job file is here but an expert on this computer has its key, so it doesn't run. */
  anExpertHereHasItsKey(key: string): boolean;
  /** Something of an employee changed: its runs, its drafts, its state. */
  onChange(listener: (key: string) => void): void;
  decide(key: string, m: EmployeeDraftDecidedMessage): Promise<DecisionApplied>;
  /** Its job file was written or changed here: read it now. */
  refresh(key: string): Promise<void>;
  /** Its first run, now, outside its schedule. */
  runNow(key: string): Promise<void>;
  /** Each employee's drafts past keeping forgotten, its corrections learned from, its approved drafts finished, its schedule looked at: every minute in the runner. */
  tick(): Promise<void>;
  /** Deleted for good: its runs stopped, its folder deleted. */
  remove(key: string): Promise<void>;
  /** Stops its runs while it is refused on its record's office (runs elsewhere, a key taken), or starts them again. */
  setRefused(key: string, why: string | null): void;
  bindTies(tiedAndPublished: (key: string) => string | null): void;
  bindWhatWasLearned(binding: (key: string) => WhatWasLearnedBinding): void;
  tiesMayHaveChanged(): void;
  setProject(key: string, project: string): void;
  whatWasLearned(key: string): WhatWasLearnedForOneExpert;
  health(key: string): HealthLog;
  dir(key: string): string;
  jobFilePath(key: string): string;
  isEmployeeSession(id: string): boolean;
  /** Some employee is tied to a published record: the runner stays up for its runs. */
  anyTied(): boolean;
  idle(): boolean;
  close(): void;
}

export function createEmployees(o: EmployeesOptions): Employees {
  const now = o.now ?? Date.now;
  const here = new Map<string, EmployeeHere>();
  const listeners: ((key: string) => void)[] = [];
  const learned = new Map<string, WhatWasLearnedForOneExpert>();
  const healths = new Map<string, HealthLog>();
  const refused = new Map<string, string>();
  const badText = new Map<string, string>();
  const chains = new Map<string, Promise<void>>();
  const saidKeyClash = new Set<string>();
  const learning = new Set<string>();
  const finishing = new Set<string>();
  // The run under way of an employee whose runs were stopped, until it has ended.
  const ending = new Map<string, Promise<void>>();
  const timers: ReturnType<typeof setInterval>[] = [];
  let binding: ((key: string) => WhatWasLearnedBinding) | null = null;
  let tied: (key: string) => string | null = () => null;
  let watcher: ExpertFiles | null = null;

  const dir = (key: string) => path.join(o.employeesDir, key);
  const jobFilePath = (key: string) => path.join(o.employeesDir, `${key}.json`);
  const changed = (key: string) => listeners.forEach((l) => l(key));
  const health = (key: string) => {
    let h = healths.get(key);
    if (!h) healths.set(key, (h = createHealthLog(path.join(o.logsDir, `employee-${key}.log`), o.now)));
    return h;
  };
  const whatWasLearned = (key: string) => {
    let w = learned.get(key);
    if (!w) {
      learned.set(key, (w = createWhatWasLearnedForOneExpert({ dir: dir(key), log: (t) => o.log(`employee ${key}: ${t}`) })));
      if (binding) w.bind(binding(key));
    }
    return w;
  };
  // Where its read clone is: where it was made, else where a new one goes.
  const readFolder = (key: string) => {
    const made = [path.join(dir(key), "read"), ...(o.clonesFolder ? [path.join(o.clonesFolder, "employees", key, "read")] : [])];
    return made.find((p) => fs.existsSync(p)) ?? made.at(-1)!;
  };
  const queue = (key: string, work: () => Promise<void>) => {
    const next = (chains.get(key) ?? Promise.resolve()).then(work).catch((err: Error) => o.log(`employee ${key}: ${err.message}`));
    chains.set(key, next);
    return next;
  };

  async function make(key: string, file: EmployeeFile | null): Promise<EmployeeHere> {
    const ledger = await openLedger(path.join(dir(key), "ledger.json"));
    const settings = o.settings;
    const e: EmployeeHere = { key, file, project: null, trunk: null, runs: null, drafts: null!, ledger, health: health(key) };
    e.drafts = createEmployeeDraftsHere({
      dir: dir(key),
      account: () => o.account,
      afterApproval: () => !!e.file?.job.afterApproval,
      ...(o.now && { now: o.now }),
      log: (t) => o.log(`employee ${key}: ${t}`),
      // A decision may let a held-back time run now, and an approval be finished; corrections are learned on the minute's tick, so a burst of rejections makes one fork.
      onDecided: () => {
        changed(key);
        void e.runs?.tick();
        void finish(e);
      },
    });
    await e.drafts.load();
    await whatWasLearned(key).load();
    return e;
  }

  // Its trunk and runs, for a job file that is there.
  async function startRunning(e: EmployeeHere) {
    const key = e.key;
    const file = () => e.file!;
    const read = readFolder(key);
    e.trunk = createEmployeeTrunk({
      key,
      job: () => trunkJobOfCardMadeFile(file(), read),
      dir: dir(key),
      read,
      health: e.health,
      projectsDir: o.projectsDir,
      appDir: o.appDir,
      binary: o.binary,
      settings: o.settings,
      git: o.git,
      gitTimeoutMs: o.gitTimeoutMs,
      ...(o.spawn && { spawn: o.spawn }),
      ...(o.env && { env: o.env }),
      ...(o.track && { track: o.track }),
      log: o.log,
      onChange: () => changed(key),
      onTrunk: () => {},
      whatWasLearned: whatWasLearned(key),
      tools: o.tools,
      experts: () => o.expertsOf(key),
      ledger: e.ledger,
      ...(o.now && { now: o.now }),
      ...(o.minuteMs && { minuteMs: o.minuteMs }),
      ...(o.cloneFrom && { cloneFrom: o.cloneFrom }),
    });
    const trunk = e.trunk;
    const deps: EmployeeRunDeps = {
      key,
      file,
      trunk,
      drafts: e.drafts,
      ledger: e.ledger,
      settings: o.settings,
      appDir: o.appDir,
      scan: o.scan,
      ask: (run, expert, question, deadline) => o.ask(key, run, expert, question, deadline),
      dayMinutesSpent: () => e.runs?.dayMinutes() ?? 0,
      now,
      log: o.log,
    };
    e.runs = createEmployeeRuns({
      dir: dir(key),
      file,
      ready: async () => !!e.file && !refused.has(key) && tied(key) !== null && (await trunk.readyForARun()),
      waiting: () => e.drafts.waiting(),
      draftsPerRun: async () => limitsOf(file(), (await o.settings()).employees).draftsPerRun,
      tryAgainAfterMinutes: async () => (await o.settings()).employees.tryAgainAfterMinutes,
      run: (run, scheduledFor, closed) => runOnce(deps, run, scheduledFor, closed),
      endLeftover: (run) => endOfRun(deps, run, "failed"),
      scan: o.scan,
      ...(o.now && { now: o.now }),
      log: (t) => o.log(`employee ${key}: ${t}`),
      onChange: () => changed(key),
      ...(o.tickMs !== undefined && { tickMs: o.tickMs }),
    });
    await trunk.start();
    await e.runs.start();
  }

  function stopRunning(e: EmployeeHere) {
    e.trunk?.stop();
    e.runs?.stop();
    if (e.runs) ending.set(e.key, e.runs.settled());
    e.trunk = null;
    e.runs = null;
  }

  async function tickOf(e: EmployeeHere) {
    await e.drafts.tidy().catch(() => {});
    void learn(e).catch((err: Error) => o.log(`employee ${e.key}: couldn't learn from its owner's corrections: ${err.message}`));
    void finish(e);
    await e.runs?.tick();
  }

  // Each approved draft waiting for what happens after approval, one at a time per employee, on a fork
  // of its newest generation; one waits while it has none.
  async function finish(e: EmployeeHere) {
    if (finishing.has(e.key) || !e.trunk) return;
    finishing.add(e.key);
    try {
      for (let d = e.drafts.toFinish()[0]; d && e.trunk; d = e.drafts.toFinish()[0]) {
        const after = e.file?.job.afterApproval;
        const id = d.draft.id;
        if (!after) {
          await e.drafts.finishing(id, "failed", "its job no longer says what happens after approval, so finish it yourself");
          changed(e.key);
          continue;
        }
        const draft = d.decision?.edited ?? { text: d.draft.text, ...(d.draft.subject && { subject: d.draft.subject }) };
        const to = d.draft.to;
        const prompt = fill(await loadEmployeePrompt(o.appDir, "employee-after-approval"), {
          edited: d.decision?.edited ? ", after changing it" : "",
          brief: after.brief.trim(),
          draft: [to && `To: ${to.name ? `${to.name} <${to.address}>` : to.address}${to.organisation ? `, ${to.organisation}` : ""}`, draft.subject && `Subject: ${draft.subject}`, "", draft.text.trim()].filter((x): x is string => typeof x === "string").join("\n"),
          tools: after.tools.join(", "),
        });
        // No generation to fork yet: it waits, and a later tick tries again.
        if (!e.trunk.grounded()) return;
        const minutes = (await o.settings()).employees.afterApprovalMinutes;
        await e.drafts.finishing(id, "running");
        changed(e.key);
        const c = await e.trunk.afterApproval({ prompt, timeoutMs: minutes * 60000 });
        // Stopped as it ran: the runner's next start says it failed.
        if (!c) return;
        const said = c.ok ? /<failed>([\s\S]*?)<\/failed>/.exec(c.turns.at(-1)?.text ?? "")?.[1]?.trim() : undefined;
        const why = !c.ok ? (c.failure!.kind === "timed-out" ? `it didn't finish within ${minutes} minutes` : c.failure!.detail) : said;
        if (why === undefined) {
          e.health.say("after-approval", { draft: id, state: "finished" });
          await e.drafts.finishing(id, "finished");
        } else {
          o.log(`employee ${e.key}: what happens after approval failed for a draft: ${why}`);
          e.health.say("after-approval", { draft: id, state: "failed", why });
          await e.drafts.finishing(id, "failed", (await o.scan(why)) ? WHY_HELD : why.slice(0, 1000));
        }
        changed(e.key);
      }
    } catch (err) {
      o.log(`employee ${e.key}: couldn't finish an approved draft: ${(err as Error).message}`);
    } finally {
      finishing.delete(e.key);
    }
  }

  // Rejections into what the employee learned, and into each expert its owner chose to teach: one
  // fork at a time per employee, at most runner.json's correctionsLearnedAtOnce each, inside its day's tokens.
  async function learn(e: EmployeeHere) {
    if (learning.has(e.key) || !e.trunk || !e.file) return;
    learning.add(e.key);
    try {
      const s = await o.settings();
      if (dayTokensSpent(e.ledger, now(), s) >= limitsOf(e.file, s.employees).dayTokens) {
        if (e.drafts.toLearn().length) e.health.say("learned", { from: "corrections", waiting: "its day's tokens are spent" });
        return;
      }
      const atOnce = s.employees.correctionsLearnedAtOnce;
      const mine = e.drafts.toLearn().filter((d) => !d.learning!.employee).slice(0, atOnce);
      if (mine.length) {
        const corrections = mine.map((d): Correction => (d.decision!.edited ? { edited: d.decision!.edited, text: d.draft.text, ...(d.draft.subject && { subject: d.draft.subject }), at: d.decision!.at } : { correction: d.decision!.correction!, text: d.draft.text, at: d.decision!.at }));
        const r = await e.trunk.learnFromCorrections(corrections);
        if (r !== "waiting") await e.drafts.learned(mine.map((d) => d.draft.id), "employee", r !== "failed");
      }
      const byExpert = new Map<string, KeptDraft[]>();
      for (const d of e.drafts.toLearn()) for (const k of d.decision?.teach ?? []) if (!d.learning!.experts.includes(k)) byExpert.set(k, [...(byExpert.get(k) ?? []), d]);
      for (const [expert, list] of byExpert) {
        const batch = list.slice(0, atOnce);
        const r = o.teach ? await o.teach(expert, batch.map((d) => ({ correction: d.decision!.correction!, draftText: d.draft.text, answers: d.answers[expert] ?? [] }))) : "waiting";
        if (r !== "waiting") await e.drafts.learned(batch.map((d) => d.draft.id), expert, r !== "failed");
      }
      changed(e.key);
    } finally {
      learning.delete(e.key);
    }
  }

  // What the key's job file says now.
  async function apply(key: string, text: string | null) {
    // A builder-made employee's job file is its own registry's (builder-employee-file.ts).
    if (text !== null && isBuilderEmployeeFileText(text)) return;
    let file: EmployeeFile | null = null;
    if (text !== null) {
      const parsed = parseEmployeeFile(text, `${key}.json`);
      if (!parsed.ok) {
        if (badText.get(key) === text) return;
        badText.set(key, text);
        const error = `${key}.json: ${parsed.field}: ${parsed.reason}`;
        o.log(`job file ${error}${here.get(key)?.file ? "; the employee keeps running as it was" : ""}`);
        health(key).say("file", { error });
        return;
      }
      badText.delete(key);
      if (parsed.unknown.length) o.log(`job file ${key}.json: fields this runner doesn't know, ignored: ${parsed.unknown.join(", ")}`);
      file = parsed.employee;
    }
    const clash = !!file && o.expertHasKey(key);
    if (clash) {
      if (!saidKeyClash.has(key)) (o.log(`employee ${key}: an expert on this computer has this key, so it doesn't run`), health(key).say("file", { error: "an expert on this computer has this key" }));
      saidKeyClash.add(key);
      file = null;
    } else saidKeyClash.delete(key);
    let e = here.get(key) ?? null;
    if (!file) {
      if (!e) return;
      if (e.file && !clash) {
        o.log(`employee ${key}: its job file was removed, so it doesn't run on this computer; its folder, record and drafts stay`);
        health(key).say("file", { gone: "yes" });
      }
      stopRunning(e);
      e.file = null;
      return changed(key);
    }
    if (!e) here.set(key, (e = await make(key, file)));
    const was = e.file;
    e.file = file;
    if (!e.trunk) await startRunning(e);
    else if (JSON.stringify(was) !== JSON.stringify(file)) {
      e.trunk.update();
      await e.runs?.jobChanged();
    }
    changed(key);
  }

  return {
    async start() {
      // Folders tied to a record whose job file is gone.
      for (const d of await fs.promises.readdir(o.employeesDir, { withFileTypes: true }).catch(() => [])) {
        if (!d.isDirectory() || fs.existsSync(jobFilePath(d.name)) || !fs.existsSync(path.join(dir(d.name), "expert-records.json"))) continue;
        here.set(d.name, await make(d.name, null));
      }
      watcher = watchExpertFiles({
        dir: o.employeesDir,
        ...(o.lookMs !== undefined && { lookMs: o.lookMs }),
        log: o.log,
        onChange: (c) => void queue(c.name, () => apply(c.name, c.kind === "removed" ? null : c.text!)),
      });
      await watcher.look();
      await Promise.all([...chains.values()]);
      if (o.tickMs !== null) {
        const timer = setInterval(() => void Promise.all([...here.values()].map((e) => tickOf(e))), o.tickMs ?? 60000);
        timer.unref?.();
        timers.push(timer);
      }
    },
    all: () => [...here.values()].sort((a, b) => a.key.localeCompare(b.key)),
    get: (key) => here.get(key) ?? null,
    stateOf: (key) => here.get(key)?.trunk?.state() ?? null,
    rowOf(key) {
      const e = here.get(key);
      if (!e) return null;
      return {
        ...(e.runs?.listing() ?? { ended: [] }),
        ...(!e.file && !saidKeyClash.has(key) && { jobFileGone: true as const }),
      };
    },
    anExpertHereHasItsKey: (key) => saidKeyClash.has(key),
    onChange: (l) => void listeners.push(l),
    async decide(key, m) {
      const e = here.get(key);
      if (!e) return { refused: "unknown-draft" };
      return e.drafts.decide(m);
    },
    refresh: async (key) => {
      const text = await fs.promises.readFile(jobFilePath(key), "utf8").catch(() => null);
      await queue(key, () => apply(key, text));
    },
    async runNow(key) {
      await here.get(key)?.runs?.runNow();
    },
    async tick() {
      await Promise.all([...here.values()].map((e) => tickOf(e)));
    },
    async remove(key) {
      await queue(key, async () => {
        const e = here.get(key);
        if (!e) return;
        const trunk = e.trunk;
        stopRunning(e);
        // Its run under way ends first, its fork ended.
        await ending.get(key);
        ending.delete(key);
        if (trunk) await trunk.remove();
        else await removeTrunkTranscripts(dir(key), o.projectsDir);
        learned.get(key)?.forget();
        learned.delete(key);
        here.delete(key);
        await e.drafts.written();
        await fs.promises.rm(dir(key), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((err: Error) => o.log(`employee ${key}: couldn't delete its folder: ${err.message}`));
        await fs.promises.rm(readFolder(key), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
        o.log(`employee ${key}: deleted, with its trunks, its clones and its folder`);
        changed(key);
      });
    },
    setRefused(key, why) {
      if (why) refused.set(key, why);
      else refused.delete(key);
      changed(key);
    },
    bindTies: (fn) => void (tied = fn),
    bindWhatWasLearned(b) {
      binding = b;
      for (const [key, w] of learned) w.bind(b(key));
    },
    tiesMayHaveChanged: () => learned.forEach((w) => w.checkTies()),
    setProject(key, project) {
      const e = here.get(key);
      if (e) e.project = project;
    },
    whatWasLearned,
    health,
    dir,
    jobFilePath,
    isEmployeeSession: (id) => [...here.values()].some((e) => e.trunk?.isTrunk(id)),
    anyTied: () => [...here.values()].some((e) => e.file && tied(e.key) !== null),
    idle: () => finishing.size === 0 && [...here.values()].every((e) => (e.trunk?.idle() ?? true) && !(e.runs?.running() ?? false)),
    close() {
      watcher?.stop();
      for (const t of timers) clearInterval(t);
      for (const e of here.values()) {
        e.trunk?.close();
        e.runs?.close();
      }
    },
  };
}

/** Whether a session is an employee's, to keep it off the floor: in the employees' folder, or a trunk of one. */
export const employeeIgnored =
  (employeesDir: string, employees: () => Pick<Employees, "isEmployeeSession"> | null, clonesFolder = "") =>
  (id: string, cwd: string | null): boolean =>
    (cwd !== null && [employeesDir, ...(clonesFolder ? [path.join(clonesFolder, "employees")] : [])].some((d) => inside(d, cwd) !== null)) || (employees()?.isEmployeeSession(id) ?? false);
