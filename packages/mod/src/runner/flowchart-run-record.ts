// The record of each run of a builder-made employee on this computer, as it goes to the employee's
// office (isoplan-app#451, ADR 0015; protocol `employee-run-record`):
// - Pieces: each line the run's walks, its restart and its review steps' answers add (record.json,
//   flowchart-run-state.ts) goes in exactly one piece, in order, the pieces numbered from 0. Piece 0
//   is cut as the run starts, with when it started and who started it (`scheduledFor` only for a run
//   its schedule started). A trial run's pieces say `trial` in place of a save, and are kept in its
//   own folder, employees/<key>/trial-runs/<run>/ (flowchart-trial-run.ts). After that a piece is cut at a step's end, at most every
//   `recordPieceSeconds` (runner.json) while lines wait, and at once at the run's end, with `ended`.
//   A new piece starts before a line would take one past MAX_RUN_RECORD_PIECE_LENGTH characters of
//   JSON or MAX_LINES_IN_A_PIECE lines. A run that never started, or failed before its first step,
//   is piece 0 alone (`alone`).
// - Checked as a piece is cut, and never changed after: each value is checked against the secret
//   patterns whole, as a person reads it (a list's items each). One that matches, or any while the
//   patterns can't be read, is `withheld`, and the runner log says which; else it is cut to
//   MAX_RUN_RECORD_VALUE_LENGTH characters of JSON and marked `cut`. A step's `failed` or the run's
//   `why` that matches says REFUSAL_HELD in its place, and the runner log holds it.
// - Kept in runs/<run>/record/<n>.json, exactly as sent, until `employee-run-record-received` names
//   it, then removed; a run that never started goes with its last piece. cut.json there says how many
//   lines are in pieces, the next piece's number and whether `ended` went, written after the pieces
//   and once the run's lines are on disk, so a restart cuts the lines after it again. A piece is sent
//   as it is cut, and again on each link.

import fs from "node:fs";
import path from "node:path";
import {
  EmployeeRunRecordMessageSchema,
  MAX_DETAIL_LENGTH,
  MAX_RUN_RECORD_PIECE_LENGTH,
  MAX_RUN_RECORD_VALUE_LENGTH,
  PROTOCOL_VERSION,
  type EmployeeRunRecordMessage,
  type EmployeeRunRecordReceivedMessage,
  type FlowchartValue,
  type RunRecordStep,
  type RunRecordValue,
} from "@isoplan/protocol";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import type { BuilderEmployeeFile } from "./builder-employee-file.js";
import { REFUSAL_HELD } from "./builder-employees.js";
import { readJson, writeJson } from "./expert-state.js";
import type { FlowchartRunStarted, FlowchartRunState } from "./flowchart-run-state.js";
import { UNREADABLE } from "./scan.js";

/** The protocol's most lines in one piece of a run's record. */
export const MAX_LINES_IN_A_PIECE = 200;

export type RunEnded = NonNullable<EmployeeRunRecordMessage["ended"]>;
/** Piece 0 of a run that is that piece alone: one that never started, or failed before its first step. */
export type RunRecordAlone = Pick<EmployeeRunRecordMessage, "run" | "save" | "scheduledFor" | "started"> & { ended: RunEnded };

/** runs/<run>/record/cut.json: how many of the run's lines are in pieces, the next piece's number, and whether `ended` went. */
interface Cut {
  version: 1;
  lines: number;
  next: number;
  ended?: true;
}

export interface FlowchartRunRecordsOptions {
  /** <claudeDir>/isoplan/employees: each builder-made employee's folder, its runs in runs/. */
  employeesDir: string;
  /** The builder-made employees here, by key: those with a job file, and those with a trial run kept. */
  keys: () => string[];
  /** Builder-made employee `key`'s office and the office's id for it, or null when it is gone. */
  employeeOf: (key: string) => Pick<BuilderEmployeeFile, "employee" | "server"> | null;
  /** The office and the office's id for the employee of the run kept in `runDir`: a trial run's own, else its job file's; null when it is gone. */
  employeeOfRun: (runDir: string) => Pick<BuilderEmployeeFile, "employee" | "server"> | null;
  /** runner.json's `employees.recordPieceSeconds`. */
  recordPieceSeconds: () => Promise<number>;
  /** Sends one message of the family to office `server` now; false when its link didn't take it. */
  send: (server: string, m: RunnerEmployeeBuilderMessage) => boolean;
  scan: (text: string) => Promise<string | null>;
  log: (text: string) => void;
}

export interface FlowchartRunRecords {
  /** Reads the pieces kept for every builder-made employee here. */
  load(): Promise<void>;
  /** Run `state` started: piece 0 is cut now. */
  started(state: FlowchartRunState): Promise<void>;
  /** A line was added to run `state` (the run state's `onLine`), or the runner started again with it: its lines are cut into a piece soon. */
  lineAdded(state: FlowchartRunState): void;
  /** Run `state` ended as `ended` says: its lines left are cut now, with it. */
  ended(state: FlowchartRunState, ended: RunEnded): Promise<void>;
  /** Run `state`'s lines not yet in a piece are cut now, not soon: before its folder goes. */
  cutLinesLeft(state: FlowchartRunState): Promise<void>;
  /** Run `piece.run` of employee `key` is piece 0 alone. */
  alone(key: string, piece: RunRecordAlone): Promise<void>;
  /** Office `server`'s connection carries the family now: every piece it hasn't got goes again. */
  linked(server: string): void;
  received(server: string, m: EmployeeRunRecordReceivedMessage): Promise<void>;
  /** Employee `key` changed: once it is gone, nothing of it is cut or sent. */
  employeeChanged(key: string): void;
  /** Whether a piece of the run kept in `runDir` waits for its office to have it. */
  keeps(runDir: string): boolean;
  /** The run kept in `runDir` is gone, its folder removed: nothing of it is cut or sent. */
  forget(runDir: string): void;
  /** Settles once every piece being cut is kept and sent. */
  settled(): Promise<void>;
  stop(): void;
}

const iso = (t: number) => new Date(t).toISOString();
const jsonLength = (value: unknown) => JSON.stringify(value).length;

/** `text` cut to take at most `room` characters as JSON. */
function textCutToFit(text: string, room: number): string {
  let n = Math.min(text.length, room);
  for (let over = jsonLength(text.slice(0, n)) - room; over > 0; over = jsonLength(text.slice(0, n)) - room) n -= over;
  return text.slice(0, n);
}

/** `value` cut to MAX_RUN_RECORD_VALUE_LENGTH characters of JSON: a text's end, a list's last items. */
export function valueCutToFit(value: FlowchartValue): { value: FlowchartValue; cut: boolean } {
  if (jsonLength(value) <= MAX_RUN_RECORD_VALUE_LENGTH) return { value, cut: false };
  if (typeof value === "string") return { value: textCutToFit(value, MAX_RUN_RECORD_VALUE_LENGTH), cut: true };
  if (!Array.isArray(value)) return { value, cut: false };
  const kept: string[] = [];
  let length = 2;
  for (const item of value) {
    const more = jsonLength(item) + (kept.length > 0 ? 1 : 0);
    if (length + more > MAX_RUN_RECORD_VALUE_LENGTH) break;
    kept.push(item);
    length += more;
  }
  if (kept.length === 0) kept.push(textCutToFit(value[0]!, MAX_RUN_RECORD_VALUE_LENGTH - 2));
  return { value: kept, cut: true };
}

/** Run `started`'s piece 0 fields: when and by whom it started, and its scheduled time when its schedule started it. */
function startedFieldsOf(started: FlowchartRunStarted): Pick<EmployeeRunRecordMessage, "scheduledFor" | "started"> {
  const by = started.by ?? "schedule";
  return { ...(by === "schedule" && { scheduledFor: iso(started.scheduledFor) }), started: { at: iso(started.startedAt), by } };
}

export function createFlowchartRunRecords(o: FlowchartRunRecordsOptions): FlowchartRunRecords {
  /** Each piece kept on disk, by its file. */
  const kept = new Map<string, { key: string; run: string; n: number; runDir: string }>();
  const cuts = new Map<string, Cut>();
  const chains = new Map<string, Promise<void>>();
  const timers = new Map<string, ReturnType<typeof setTimeout> | null>();
  const lastCutAt = new Map<string, number>();
  let stopped = false;

  const runDirOf = (key: string, run: string) => path.join(o.employeesDir, key, "runs", run);
  const keyOf = (runDir: string) => path.basename(path.dirname(path.dirname(runDir)));
  /** The folders a run of an employee may be kept in: its runs, and its trial runs. */
  const RUN_FOLDERS = ["runs", "trial-runs"];
  const pieceFile = (runDir: string, n: number) => path.join(runDir, "record", `${n}.json`);
  const queue = (runDir: string, work: () => Promise<void>) => {
    const next = (chains.get(runDir) ?? Promise.resolve()).then(work).catch((err: Error) => o.log(`builder-made employee ${keyOf(runDir)}: the record of run ${path.basename(runDir)} couldn't be kept: ${err.message}`));
    chains.set(runDir, next);
    return next;
  };

  async function cutOf(runDir: string): Promise<Cut> {
    const known = cuts.get(runDir);
    if (known) return known;
    const read = (await readJson(path.join(runDir, "record", "cut.json"))) as Cut | null;
    const cut: Cut = read?.version === 1 ? read : { version: 1, lines: 0, next: 0 };
    cuts.set(runDir, cut);
    return cut;
  }

  // What the secret check found in `text`: the pattern, UNREADABLE, or null.
  async function hitIn(texts: readonly string[]): Promise<string | null> {
    for (const text of texts) {
      const hit = await o.scan(text);
      if (hit) return hit;
    }
    return null;
  }
  const matched = (hit: string) => (hit === UNREADABLE ? "the secret patterns can't be read" : `it matched the secret pattern ${hit}`);

  async function valueShown(key: string, run: string, step: string, v: RunRecordValue): Promise<RunRecordValue> {
    if (v.value === undefined) return v;
    const hit = await hitIn(typeof v.value === "string" ? [v.value] : Array.isArray(v.value) ? v.value : [String(v.value)]);
    if (hit) {
      o.log(`builder-made employee ${key}: run ${run}: the record of step ${step} withholds "${v.name}": ${matched(hit)}`);
      const { value: _, cut: __, ...rest } = v;
      return { ...rest, withheld: true };
    }
    const shown = valueCutToFit(v.value);
    return { ...v, value: shown.value, ...(shown.cut && { cut: true as const }) };
  }

  // Words of the run that leave in its record: REFUSAL_HELD where they match, and the runner log holds them.
  async function wordsShown(key: string, run: string, what: string, text: string): Promise<string> {
    const hit = await o.scan(text);
    if (!hit) return text.slice(0, MAX_DETAIL_LENGTH);
    o.log(`builder-made employee ${key}: run ${run}: ${what} isn't in its record, since ${matched(hit)}: ${text}`);
    return REFUSAL_HELD;
  }

  async function lineShown(key: string, run: string, line: RunRecordStep): Promise<RunRecordStep> {
    const shown = async (values: RunRecordValue[]) => Promise.all(values.map((v) => valueShown(key, run, line.step, v)));
    return {
      ...line,
      tookIn: await shown(line.tookIn),
      gaveOut: await shown(line.gaveOut),
      ...(line.failed !== undefined && { failed: await wordsShown(key, run, `why step ${line.step} failed`, line.failed) }),
    };
  }

  const endedShown = async (key: string, run: string, ended: RunEnded): Promise<RunEnded> => ({ ...ended, ...(ended.why !== undefined && { why: await wordsShown(key, run, "why it ended", ended.why) }) });

  // Keeps each piece, then the cut, then sends the pieces.
  async function keep(key: string, runDir: string, pieces: EmployeeRunRecordMessage[], cut: Cut) {
    const here = o.employeeOfRun(runDir);
    for (const piece of pieces) {
      const file = pieceFile(runDir, piece.n);
      await writeJson(file, piece);
      kept.set(file, { key, run: piece.run, n: piece.n, runDir });
    }
    await writeJson(path.join(runDir, "record", "cut.json"), cut);
    cuts.set(runDir, cut);
    if (here && !stopped) for (const piece of pieces) o.send(here.server, piece);
  }

  // The lines of `state` not yet in a piece, in pieces, with `ended` on the last; piece 0 with when and by whom it started.
  async function cut(state: FlowchartRunState, ended?: RunEnded) {
    const key = keyOf(state.dir);
    const here = o.employeeOfRun(state.dir);
    if (!here || stopped) return;
    lastCutAt.set(state.dir, Date.now());
    await state.written();
    const before = await cutOf(state.dir);
    const { run, save, trial } = state.started;
    const lines = state.lines().slice(before.lines);
    const end = before.ended ? undefined : ended && (await endedShown(key, run, ended));
    if (before.next > 0 && lines.length === 0 && !end) return;
    const shown: RunRecordStep[] = [];
    for (const line of lines) shown.push(await lineShown(key, run, line));
    const first = before.next === 0 ? startedFieldsOf(state.started) : {};
    const pieceOf = (n: number, steps: RunRecordStep[], last: boolean): EmployeeRunRecordMessage => ({
      type: "employee-run-record",
      v: PROTOCOL_VERSION,
      employee: here.employee,
      run,
      ...(trial ? { trial } : { save }),
      n,
      ...(n === 0 && first),
      steps,
      ...(last && end && { ended: end }),
    });
    // Room for lines beside the most a piece of this cut holds but its lines: piece 0's fields and the end.
    const room = MAX_RUN_RECORD_PIECE_LENGTH - jsonLength({ ...pieceOf(0, [], true), n: Number.MAX_SAFE_INTEGER });
    const groups: RunRecordStep[][] = [[]];
    let used = 0;
    for (const line of shown) {
      const size = jsonLength(line) + 1;
      const group = groups.at(-1)!;
      if (group.length > 0 && (group.length === MAX_LINES_IN_A_PIECE || used + size > room)) {
        groups.push([line]);
        used = size;
      } else {
        group.push(line);
        used += size;
      }
    }
    const pieces: EmployeeRunRecordMessage[] = [];
    let n = before.next;
    for (const [i, steps] of groups.entries()) {
      const parsed = EmployeeRunRecordMessageSchema.safeParse(pieceOf(n, steps, i === groups.length - 1));
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        o.log(`builder-made employee ${key}: run ${run}: ${steps.length} lines of its record don't fit the protocol (${[...issue.path.map(String), issue.message].join(": ")}), so they aren't sent`);
        continue;
      }
      pieces.push(parsed.data);
      n++;
    }
    await keep(key, state.dir, pieces, { version: 1, lines: before.lines + lines.length, next: n, ...((before.ended || end) && { ended: true as const }) });
  }

  function cutSoon(state: FlowchartRunState) {
    if (stopped || timers.has(state.dir)) return;
    timers.set(state.dir, null);
    void o.recordPieceSeconds().then((seconds) => {
      if (!timers.has(state.dir) || stopped) return;
      const wait = Math.max(0, (lastCutAt.get(state.dir) ?? 0) + seconds * 1000 - Date.now());
      const timer = setTimeout(() => {
        timers.delete(state.dir);
        void queue(state.dir, () => cut(state));
      }, wait);
      timer.unref?.();
      timers.set(state.dir, timer);
    });
  }

  function cancelSoon(runDir: string) {
    const timer = timers.get(runDir);
    if (timer) clearTimeout(timer);
    timers.delete(runDir);
  }

  return {
    async load() {
      for (const key of o.keys()) {
        for (const folder of RUN_FOLDERS) {
          const runs = path.join(o.employeesDir, key, folder);
          for (const run of await fs.promises.readdir(runs).catch(() => [] as string[])) {
            for (const name of await fs.promises.readdir(path.join(runs, run, "record")).catch(() => [] as string[])) {
              const n = /^(\d+)\.json$/.exec(name)?.[1];
              if (n !== undefined) kept.set(path.join(runs, run, "record", name), { key, run, n: Number(n), runDir: path.join(runs, run) });
            }
          }
        }
      }
    },
    started: (state) => queue(state.dir, () => cut(state)),
    lineAdded: cutSoon,
    ended(state, ended) {
      cancelSoon(state.dir);
      return queue(state.dir, () => cut(state, ended));
    },
    cutLinesLeft(state) {
      cancelSoon(state.dir);
      return queue(state.dir, () => cut(state));
    },
    alone(key, piece) {
      const runDir = runDirOf(key, piece.run);
      return queue(runDir, async () => {
        const here = o.employeeOfRun(runDir);
        if (!here || stopped) return;
        const m = { type: "employee-run-record" as const, v: PROTOCOL_VERSION, employee: here.employee, ...piece, n: 0, steps: [], ended: await endedShown(key, piece.run, piece.ended) };
        const parsed = EmployeeRunRecordMessageSchema.safeParse(m);
        if (!parsed.success) return o.log(`builder-made employee ${key}: the record of run ${piece.run} doesn't fit the protocol (${parsed.error.issues[0]!.message}), so it isn't sent`);
        await keep(key, runDir, [parsed.data], { version: 1, lines: 0, next: 1, ended: true });
      });
    },
    linked(server) {
      const waiting = [...kept].filter(([, k]) => o.employeeOfRun(k.runDir)?.server === server).sort(([, a], [, b]) => a.run.localeCompare(b.run) || a.n - b.n);
      for (const [file, k] of waiting) {
        void queue(k.runDir, async () => {
          const piece = kept.has(file) ? ((await readJson(file)) as EmployeeRunRecordMessage | null) : null;
          if (piece && !stopped && o.employeeOfRun(k.runDir)?.server === server) o.send(server, piece);
        });
      }
    },
    received(server, m) {
      const entry = [...kept].find(([, k]) => {
        const here = o.employeeOfRun(k.runDir);
        return k.run === m.run && k.n === m.n && here?.server === server && here.employee === m.employee;
      });
      if (entry === undefined) return Promise.resolve();
      const [file, { key, runDir }] = entry;
      return queue(runDir, async () => {
        if (!kept.delete(file)) return;
        await fs.promises.rm(file, { force: true });
        // A run that never started is its record alone: once the office has it, nothing of it is left to keep.
        const neverStarted = !fs.existsSync(path.join(runDir, "run.json"));
        if (neverStarted && ![...kept.values()].some((k) => k.key === key && k.run === m.run)) {
          await fs.promises.rm(runDir, { recursive: true, force: true });
          cuts.delete(runDir);
        }
      });
    },
    employeeChanged(key) {
      if (o.employeeOf(key)) return;
      for (const [file, k] of [...kept]) if (k.key === key) kept.delete(file);
      for (const runDir of [...timers.keys()]) if (keyOf(runDir) === key) cancelSoon(runDir);
    },
    keeps: (runDir) => [...kept.values()].some((k) => k.runDir === runDir),
    forget(runDir) {
      cancelSoon(runDir);
      cuts.delete(runDir);
      lastCutAt.delete(runDir);
      for (const [file, k] of [...kept]) if (k.runDir === runDir) kept.delete(file);
    },
    settled: async () => void (await Promise.all(chains.values())),
    stop() {
      stopped = true;
      for (const runDir of [...timers.keys()]) cancelSoon(runDir);
    },
  };
}
