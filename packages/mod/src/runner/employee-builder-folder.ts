// Where an employee builder's session (isoplan-app#456) runs on its person's computer, and what its
// data layer reads from that folder alone (data-layer/report-session.ts):
//
// - Its folder is `<claude dir>/isoplan/employee-builder/<employee id>/`, outside the employees
//   folder, so the runner never takes it for an employee's own (employees.ts `employeeIgnored`). It
//   is no repo: the session reads and changes the job through the builder's tools alone.
// - Beside it, `<employee id>.json` says which office the employee is on and its key, written as a
//   session starts there. A folder without it, or whose file names another employee, is no builder's.
// - Its project is `local:<machine>/employee-builder/<employee id>`, named by the employee's key, as
//   the protocol's hello asks of a session that names its employee.

import fs from "node:fs/promises";
import path from "node:path";
import { EmployeeIdSchema, ExpertNameSchema, type Project } from "@isoplan/protocol";
import { pathKey } from "../data-layer/git.js";

/** What a builder's folder says of its session: the office it reports to, and the employee it builds. */
export interface EmployeeBuilderFolder {
  server: string;
  employee: string;
  key: string;
}

const builderDir = (claudeDir: string) => path.join(claudeDir, "isoplan", "employee-builder");

/** The folder an employee builder's session for `employee` runs in. */
export const employeeBuilderFolderPath = (claudeDir: string, employee: string) => path.join(builderDir(claudeDir), employee);

/** Whether `cwd` is in the place employee builder sessions run, whatever its folder says. */
export const inEmployeeBuilderFolder = (claudeDir: string, cwd: string) => pathKey(path.dirname(path.resolve(cwd))) === pathKey(builderDir(claudeDir));

/** Makes the folder for `about.employee`'s builder sessions and writes what it says beside it: the folder. */
export async function writeEmployeeBuilderFolder(claudeDir: string, about: EmployeeBuilderFolder): Promise<string> {
  const folder = employeeBuilderFolderPath(claudeDir, about.employee);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(builderDir(claudeDir), `${about.employee}.json`), JSON.stringify(about, null, 2) + "\n");
  return folder;
}

/** What `cwd` says of its session when it is an employee builder's folder; null for any other folder. */
export async function employeeBuilderFolderOf(claudeDir: string, cwd: string): Promise<EmployeeBuilderFolder | null> {
  const folder = path.resolve(cwd);
  if (pathKey(path.dirname(folder)) !== pathKey(builderDir(claudeDir))) return null;
  const employee = path.basename(folder);
  if (!EmployeeIdSchema.safeParse(employee).success) return null;
  const text = await fs.readFile(path.join(builderDir(claudeDir), `${employee}.json`), "utf8").catch(() => null);
  if (text === null) return null;
  let about: Partial<EmployeeBuilderFolder>;
  try {
    about = JSON.parse(text);
  } catch {
    return null;
  }
  if (about?.employee !== employee || typeof about.server !== "string" || !about.server || !ExpertNameSchema.safeParse(about.key).success) return null;
  return { server: about.server, employee, key: about.key! };
}

/** The project an employee builder's session on `machine` reports as: no folder, its employee's id, named by its key. */
export const employeeBuilderProject = (machine: string, about: EmployeeBuilderFolder): Project => ({ id: `local:${machine}/employee-builder/${about.employee}`, name: about.key });
