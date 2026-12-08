// The job file of an employee made in the employee builder (isoplan-app#450, CONTEXT.md: Employee
// builder), ~/.claude/isoplan/employees/<key>.json with `version: 2`: the runner writes it from the
// office's `employee-job` message, never a person. It holds the office server it came from (its
// data-layer address), the office's id for the employee, the save it is, whether the employee is
// on, and its job as a flowchart. The file's base name is the employee's key. Card-made job files
// (`version: 1`, employee-file.ts) sit beside it in the same folder: employees.ts leaves a
// `version: 2` file to the builder-made employees' registry, and a released runner refuses one in
// words.
//
// - Parsed with the protocol's schemas: plain checks, no I/O, a newer version refused, the first bad
//   field named with why.
// - Written whole with writeJson, so a reader never sees half of it.
// - Until storage and the feedback step are built (isoplan-app#452), a job holding a get, set, remove
//   or feedback step is refused in words (`whyTheJobCantRunHere`).

import path from "node:path";
import { EmployeeIdSchema, EmployeeSaveIdSchema, ExpertNameSchema, FlowchartJobSchema, type EmployeeId, type EmployeeSaveId, type FlowchartJob } from "@isoplan/protocol";
import { writeJson } from "./expert-state.js";

export interface BuilderEmployeeFile {
  version: 2;
  /** The office server it was saved on, by its data-layer address. */
  server: string;
  /** The office's id for the employee. */
  employee: EmployeeId;
  /** The save this job is. */
  save: EmployeeSaveId;
  on: boolean;
  job: FlowchartJob;
}

export type ParsedBuilderEmployee = { ok: true; employee: BuilderEmployeeFile } | { ok: false; field: string; reason: string };

// The kinds of step this runner can't run yet: isoplan-app#452 builds them.
const KINDS_NOT_RUN_HERE_YET: ReadonlySet<string> = new Set(["get", "set", "remove", "feedback"]);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Whether `text` is a job file of `version: 2`, which employees.ts leaves to the builder-made employees' registry. */
export function isBuilderEmployeeFileText(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) && value.version === 2;
  } catch {
    return false;
  }
}

/** Why the Isoplan app on this computer can't run `job`, in words, or null when it can. */
export function whyTheJobCantRunHere(job: FlowchartJob): string | null {
  const step = job.steps.find((s) => KINDS_NOT_RUN_HERE_YET.has(s.kind));
  return step ? `The step "${step.title}" is a ${step.kind} step, which the Isoplan app on this computer can't run yet.` : null;
}

/** `text` as the job file named `fileName`, whose base name is the employee's key. */
export function parseBuilderEmployeeFile(text: string, fileName: string): ParsedBuilderEmployee {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch (err) {
    return { ok: false, field: "(file)", reason: `isn't valid JSON: ${(err as Error).message}` };
  }
  const bad = (field: string, reason: string) => ({ ok: false as const, field, reason });
  if (!isObject(o)) return bad("(file)", "must be a JSON object");
  if (!ExpertNameSchema.safeParse(path.basename(fileName, ".json")).success) return bad("(file)", "its name must be the employee's key: lowercase letters, digits and dashes");
  if (o.version === undefined) return bad("version", "is required");
  if (typeof o.version === "number" && Number.isInteger(o.version) && o.version > 2) return bad("version", `is ${o.version}: written for a newer runner; update the Isoplan plugin on this computer`);
  if (o.version !== 2) return bad("version", "must be 2");
  if (typeof o.server !== "string" || !o.server) return bad("server", o.server === undefined ? "is required" : "must be the office server's address");
  if (!EmployeeIdSchema.safeParse(o.employee).success) return bad("employee", o.employee === undefined ? "is required" : "must be the office's id for the employee");
  if (!EmployeeSaveIdSchema.safeParse(o.save).success) return bad("save", o.save === undefined ? "is required" : "must be the office's id for the save");
  if (typeof o.on !== "boolean") return bad("on", o.on === undefined ? "is required" : "must be true or false");
  const job = FlowchartJobSchema.safeParse(o.job);
  if (!job.success) {
    const issue = job.error.issues[0]!;
    return bad(["job", ...issue.path].join("."), issue.code === "invalid_type" && issue.input === undefined ? "is required" : issue.message);
  }
  const why = whyTheJobCantRunHere(job.data);
  if (why) return bad("job.steps", why);
  return { ok: true, employee: { version: 2, server: o.server, employee: o.employee as EmployeeId, save: o.save as EmployeeSaveId, on: o.on, job: job.data } };
}

export const builderEmployeeFilePath = (employeesDir: string, key: string) => path.join(employeesDir, `${key}.json`);

/** Writes the job file of employee `key` whole. */
export const writeBuilderEmployeeFile = (employeesDir: string, key: string, f: BuilderEmployeeFile) => writeJson(builderEmployeeFilePath(employeesDir, key), f);
