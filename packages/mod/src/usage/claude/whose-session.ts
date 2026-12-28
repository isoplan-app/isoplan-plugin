// Whose a session is, where its transcript alone doesn't say:
//
// - Isoplan's own (an expert's, an employee's) count nowhere. They are known by the folder they run
//   in, as the runner keeps them off the floor.
// - One driven from the floor runs `claude -p` (runner/session.ts), so its transcript looks like a
//   script's. Each is recorded as its person starts it (profile/driven-sessions.ts). The runner's
//   process registry lists it too, from its start until it is handed back, removed or crowded out,
//   which finds the ones started before there was a record. A session started for a lead's task, and
//   the employee builder's, are driven by no person.

import fs from "node:fs/promises";
import path from "node:path";
import { readDrivenSessions } from "../../profile/driven-sessions.js";
import { profileDir } from "../../profile/folder.js";
import { employeeIgnored } from "../../runner/employees.js";
import { expertIgnored } from "../../runner/experts.js";
import { parseRegistry, registryPath } from "../../runner/registry.js";
import { readClonesFolders } from "../../runner/repo-folders.js";

/** Whether a session that ran in `cwd` is one Isoplan started for itself. */
export async function isoplansOwn(claudeDir: string): Promise<(id: string, cwd: string) => boolean> {
  const isoplan = path.join(claudeDir, "isoplan");
  const clones = await readClonesFolders(claudeDir);
  const experts = expertIgnored(path.join(isoplan, "experts"), () => null, clones);
  const employees = ["", ...clones].map((folder) => employeeIgnored(path.join(isoplan, "employees"), () => null, folder));
  return (id, cwd) => experts(id, cwd) || employees.some((is) => is(id, cwd));
}

/** The ids of the sessions a person drove from the floor. */
export async function drivenFromTheFloor(claudeDir: string): Promise<Set<string>> {
  const records = parseRegistry(await fs.readFile(registryPath(claudeDir), "utf8").catch(() => ""));
  const recorded = await readDrivenSessions(profileDir(claudeDir)).catch(() => ({}));
  const listed = (records ?? []).filter((r) => r.kind === "driven" && r.driven?.task === undefined && !r.driven?.builder);
  return new Set([...Object.keys(recorded), ...listed.map((r) => r.session.slice(r.session.indexOf(":") + 1))]);
}
