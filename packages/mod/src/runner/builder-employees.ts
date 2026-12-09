// The employees made in the employee builder on this computer (isoplan-app#450): one per job file of
// `version: 2` in ~/.claude/isoplan/employees (builder-employee-file.ts), each kept in
// employees/<key>/ beside it. Card-made employees (employees.ts) share the folder and leave these
// files alone. Each office's link (builder-employee-link.ts) hands it that office's messages.
//
// - A saved job (`employee-job`) is written as the employee's job file and answered
//   `employee-job-applied`, with `on` and, when on, the next scheduled time; the same save and `on`
//   again is answered again with nothing written.
// - It is refused in words, the file left as it was, when its key is held here by an expert, an
//   employee made with the card, or another builder-made employee (from another office server, since
//   a key is unique on its own), a trial run of one kept here included; when this computer holds the employee under another key; when the
//   job holds a step this computer can't run yet; or when the check finds a problem, with this
//   computer's connected tools (connected-tools-here.ts) once they are read. A save this computer
//   already holds from that office isn't checked again: only its `on` is written. Every refusal is
//   secret-checked first: a match says only that the runner log has it, and while the patterns can't
//   be read nothing is answered (the office sends the job again on its next link).
// - `employees-on-this-computer` removes the job file and folder of each builder-made employee of
//   that office it doesn't list, so a computer that was offline at a removal heals itself; its trunk
//   and runs (builder-employee-runs.ts) are stopped first.
// - One change at a time, in the order they came.

import fs from "node:fs";
import path from "node:path";
import { checkFlowchartJob, employeeDisplayName, expertDisplayName, JobScheduleSchema, MAX_DETAIL_LENGTH, PROTOCOL_VERSION, type EmployeeId, type ConnectedTool, type EmployeeJobAppliedMessage, type EmployeeJobMessage } from "@isoplan/protocol";
import { builderEmployeeFilePath, isBuilderEmployeeFileText, parseBuilderEmployeeFile, whyTheJobCantRunHere, writeBuilderEmployeeFile, type BuilderEmployeeFile } from "./builder-employee-file.js";
import { scheduledAfter } from "./employee-schedule.js";
import { readJson } from "./expert-state.js";
import { UNREADABLE } from "./scan.js";

/** What a refusal says when its own words matched a secret pattern. */
export const REFUSAL_HELD = "why matched a secret pattern, so only the runner log on this computer says it";
/** What a refusal says when this computer couldn't write the job file. */
export const COULD_NOT_WRITE = "this computer couldn't write the job file; the runner log there says why";

export interface BuilderEmployeesOptions {
  /** <claudeDir>/isoplan/employees: the job files, and each employee's folder. */
  employeesDir: string;
  /** Whether an expert file or instance file here has the key. */
  expertHasKey: (key: string) => boolean;
  /** Whether an employee made with the card is here under the key, its job file gone or not. */
  cardMadeHasKey: (key: string) => boolean;
  /** The tools connected on this computer, once a read under way has ended; null before the first. */
  connectedTools: () => Promise<readonly ConnectedTool[] | null>;
  scan: (text: string) => Promise<string | null>;
  log: (text: string) => void;
  now?: () => number;
}

/** One builder-made employee on this computer. */
export interface BuilderEmployeeHere {
  key: string;
  file: BuilderEmployeeFile;
}

export interface BuilderEmployees {
  /** Settles once every job file of `version: 2` is read. */
  start(): Promise<void>;
  all(): BuilderEmployeeHere[];
  get(key: string): BuilderEmployeeHere | null;
  /** Office `server`'s saved job: written, or refused in words; null when nothing may be answered now. */
  apply(server: string, m: EmployeeJobMessage): Promise<EmployeeJobAppliedMessage | null>;
  /** Why office `server`'s employee `employee` can't be key `key` here, in words, or null: a trial run's folder (isoplan-app#451) is checked as a save is. */
  whyNotThisKey(server: string, employee: EmployeeId, key: string): Promise<string | null>;
  /** Office `server`'s builder-made employees on this computer: every other one of that office is removed. */
  listed(server: string, employees: readonly EmployeeId[]): Promise<void>;
  /** Something of an employee changed: its job file written or removed. */
  onChange(listener: (key: string) => void): void;
  /** An employee is about to be removed: its job file and folder go once every listener has settled. */
  onRemoving(listener: (key: string) => Promise<void>): void;
  dir(key: string): string;
}

export function createBuilderEmployees(o: BuilderEmployeesOptions): BuilderEmployees {
  const now = o.now ?? Date.now;
  const here = new Map<string, BuilderEmployeeHere>();
  const listeners: ((key: string) => void)[] = [];
  const removing: ((key: string) => Promise<void>)[] = [];
  let chain: Promise<unknown> = Promise.resolve();

  const dir = (key: string) => path.join(o.employeesDir, key);
  const changed = (key: string) => listeners.forEach((l) => l(key));
  const queue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work);
    chain = next.catch(() => {});
    return next;
  };

  // A trial run kept under the key, as its trial.json names it, of an employee other than office `server`'s `m.employee`.
  async function trialRunOfAnotherEmployee(server: string, m: Pick<EmployeeJobMessage, "employee" | "key">): Promise<{ server: string } | null> {
    const runs = path.join(dir(m.key), "trial-runs");
    for (const run of await fs.promises.readdir(runs).catch(() => [] as string[])) {
      const trial = (await readJson(path.join(runs, run, "trial.json"))) as { server: string; employee: EmployeeId } | null;
      if (trial && (trial.server !== server || trial.employee !== m.employee)) return trial;
    }
    return null;
  }

  // Why the key can't be this employee's here, in words, or null.
  async function whyNotThisKey(server: string, m: Pick<EmployeeJobMessage, "employee" | "key">): Promise<string | null> {
    const held = [...here.values()].find((e) => e.file.employee === m.employee);
    if (held && held.key !== m.key) return `This computer runs this employee as ${employeeDisplayName(held.key)}, so it can't take it as ${employeeDisplayName(m.key)}.`;
    if (o.expertHasKey(m.key)) return `An expert called ${expertDisplayName(m.key)} is on this computer, so an employee can't be called ${employeeDisplayName(m.key)} here.`;
    const other = here.get(m.key);
    // Named by the key both offices hold: never anything of another office's job.
    if (other && other.file.employee !== m.employee) return `Another employee called ${employeeDisplayName(m.key)} already runs on this computer${other.file.server === server ? "" : ", from another office server"}.`;
    // A trial run kept under the key (flowchart-trial-run.ts) is another employee's too, until it is over.
    const trial = await trialRunOfAnotherEmployee(server, m);
    if (trial) return `Another employee called ${employeeDisplayName(m.key)} has a trial run on this computer${trial.server === server ? "" : ", from another office server"}.`;
    const text = await fs.promises.readFile(builderEmployeeFilePath(o.employeesDir, m.key), "utf8").catch(() => null);
    if (o.cardMadeHasKey(m.key) || (text !== null && !isBuilderEmployeeFileText(text))) return `Another employee called ${employeeDisplayName(m.key)} already runs on this computer.`;
    return null;
  }

  // Why the job can't run here, in words, or null.
  const whyNotThisJob = async (m: EmployeeJobMessage): Promise<string | null> => whyTheJobCantRunHere(m.job) ?? checkFlowchartJob(m.job, (await o.connectedTools()) ?? undefined)[0]?.says ?? null;

  // The next scheduled time of a job that is on.
  function nextRunAt(f: BuilderEmployeeFile): string | undefined {
    const { every, at, on, timeZone } = f.job.schedule;
    const schedule = JobScheduleSchema.safeParse({ every, at, ...(on !== undefined && { on }), ...(timeZone !== undefined && { timeZone }) });
    return f.on && schedule.success ? new Date(scheduledAfter(schedule.data, now())).toISOString() : undefined;
  }

  const applied = (f: BuilderEmployeeFile): EmployeeJobAppliedMessage => {
    const next = nextRunAt(f);
    return { type: "employee-job-applied", v: PROTOCOL_VERSION, employee: f.employee, save: f.save, on: f.on, ...(next && { nextRunAt: next }) };
  };

  async function refused(m: EmployeeJobMessage, why: string): Promise<EmployeeJobAppliedMessage | null> {
    o.log(`builder-made employee ${m.key}: save ${m.save} refused: ${why}`);
    const hit = await o.scan(why);
    if (hit === UNREADABLE) return (o.log(`builder-made employee ${m.key}: the secret patterns can't be read, so the refusal isn't sent`), null);
    return { type: "employee-job-applied", v: PROTOCOL_VERSION, employee: m.employee, save: m.save, refused: hit ? REFUSAL_HELD : why.slice(0, MAX_DETAIL_LENGTH) };
  }

  return {
    async start() {
      for (const name of await fs.promises.readdir(o.employeesDir).catch(() => [] as string[])) {
        if (!name.endsWith(".json")) continue;
        const text = await fs.promises.readFile(path.join(o.employeesDir, name), "utf8").catch(() => null);
        if (text === null || !isBuilderEmployeeFileText(text)) continue;
        const parsed = parseBuilderEmployeeFile(text, name);
        if (!parsed.ok) {
          o.log(`job file ${name}: ${parsed.field}: ${parsed.reason}`);
          continue;
        }
        here.set(path.basename(name, ".json"), { key: path.basename(name, ".json"), file: parsed.employee });
      }
    },
    all: () => [...here.values()].sort((a, b) => a.key.localeCompare(b.key)),
    get: (key) => here.get(key) ?? null,
    apply: (server, m) =>
      queue(async () => {
        const was = here.get(m.key)?.file;
        // A save this computer already holds from this server was checked when it came, so turning it
        // on or off, or the same save again, is never refused over a tool that has since dropped off.
        const held = was !== undefined && was.server === server && was.employee === m.employee && was.save === m.save;
        const why = (await whyNotThisKey(server, m)) ?? (held ? null : await whyNotThisJob(m));
        if (why) return refused(m, why);
        if (held && was.on === m.on) return applied(was);
        const file: BuilderEmployeeFile = { version: 2, server, employee: m.employee, save: m.save, on: m.on, job: m.job };
        try {
          await writeBuilderEmployeeFile(o.employeesDir, m.key, file);
        } catch (err) {
          o.log(`builder-made employee ${m.key}: couldn't write its job file: ${(err as Error).message}`);
          return refused(m, COULD_NOT_WRITE);
        }
        here.set(m.key, { key: m.key, file });
        o.log(`builder-made employee ${m.key}: save ${m.save} from ${server} written, ${m.on ? "on" : "off"}`);
        changed(m.key);
        return applied(file);
      }),
    whyNotThisKey: (server, employee, key) => whyNotThisKey(server, { employee, key }),
    listed: (server, employees) =>
      queue(async () => {
        const keep = new Set(employees);
        for (const e of [...here.values()]) {
          if (e.file.server !== server || keep.has(e.file.employee)) continue;
          // Its run under way ends, and its processes with it, before its folder goes.
          await Promise.all(removing.map((l) => l(e.key).catch((err: Error) => o.log(`builder-made employee ${e.key}: couldn't stop it before removing it: ${err.message}`))));
          try {
            await fs.promises.rm(builderEmployeeFilePath(o.employeesDir, e.key), { force: true, maxRetries: 5, retryDelay: 200 });
            await fs.promises.rm(dir(e.key), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
          } catch (err) {
            o.log(`builder-made employee ${e.key}: couldn't remove it: ${(err as Error).message}`);
            continue;
          }
          here.delete(e.key);
          o.log(`builder-made employee ${e.key}: ${server} no longer lists it on this computer, so its job file and folder are removed`);
          changed(e.key);
        }
      }),
    onChange: (l) => void listeners.push(l),
    onRemoving: (l) => void removing.push(l),
    dir,
  };
}
