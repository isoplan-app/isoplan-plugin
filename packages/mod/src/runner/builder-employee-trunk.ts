// What a builder-made employee's trunk reads of its job (isoplan-app#450): the `TrunkJob` view of a
// version 2 job file (builder-employee-file.ts), for createEmployeeTrunk (employee.ts).
// - Every process of it runs in the employee's own folder, employees/<key>/: no repo is needed. A repo
//   an AI step names is a read clone in employees/<key>/repos/, given with `--add-dir` on its trunk
//   and every fork: its `clones`, which the trunk makes from this computer's checkout of each repo
//   before it grounds, and brings up to date before each run.
// - It is given every AI and tool step's tools together (of the steps a run can reach), each step's list kept by its id, and Bash and
//   the tools that write files when one of its AI steps runs commands and writes files.
// - Its model is runner.json's `employees.stepModels.ai`. A change to it, to the job's rules or
//   examples, to its repos, its tools or its experts grounds a new generation before the next run; a
//   step's brief, inputs and outputs reach each step in its own prompt, so changing them doesn't.
// - Its grounding is one turn, prompts/employee-flowchart-grounding.md.

import { createHash } from "node:crypto";
import path from "node:path";
import { stepsARunCanReach, type AiStep, type FlowchartJob, type Repo, type ToolStep } from "@isoplan/protocol";
import type { BuilderEmployeeFile } from "./builder-employee-file.js";
import { flowchartGroundingValues } from "./builder-employee-prompts.js";
import { flowchartBuiltInsOf } from "./employee-claude.js";
import type { TrunkJob } from "./employee.js";

/** The folder of the read clone of `repo`, in employee folder `dir`. */
export const flowchartRepoFolder = (dir: string, repo: Repo) => path.join(dir, "repos", repo.id.replace(/[^A-Za-z0-9._-]+/g, "-"));

// A step no arrow reaches never runs, and the check at save skips it, so nothing of it reaches the trunk.
const stepsWithTools = (job: FlowchartJob) => {
  const reached = stepsARunCanReach(job);
  return job.steps.filter((s): s is AiStep | ToolStep => reached.has(s.id) && (s.kind === "ai" || s.kind === "tool"));
};

/** The tools a step of a flowchart job uses: an AI step's list, a tool step's one tool. */
export const toolsOfStep = (step: AiStep | ToolStep): string[] => (step.kind === "ai" ? step.tools : step.tool ? [step.tool] : []);

/** The repos the AI steps a run can reach name, each once. */
export function reposOf(job: FlowchartJob): Repo[] {
  const repos = new Map<string, Repo>();
  for (const s of stepsWithTools(job)) if (s.kind === "ai" && s.repo && !repos.has(s.repo.id)) repos.set(s.repo.id, s.repo);
  return [...repos.values()];
}

/** A builder-made employee's trunk, in its folder `dir`, grounded with `model`: of its job file's job, or of a trial run's (isoplan-app#451). */
export function trunkJobOfBuilderEmployee(f: Pick<BuilderEmployeeFile, "job">, dir: string, model: string): TrunkJob {
  const job = f.job;
  const steps = stepsWithTools(job);
  const tools = Object.fromEntries(steps.map((s) => [s.id, toolsOfStep(s)]));
  const commands = steps.some((s) => s.kind === "ai" && s.runsCommandsAndWritesFiles === true);
  const builtIns = flowchartBuiltInsOf(Object.values(tools), commands);
  const repos = reposOf(job);
  const addDirs = repos.map((r) => flowchartRepoFolder(dir, r));
  const experts = [...new Set(steps.flatMap((s) => (s.kind === "ai" ? s.experts : [])))].sort();
  const every = [...new Set(Object.values(tools).flat())];
  return {
    model,
    fingerprint: createHash("sha256").update(JSON.stringify([model, job.rules, job.examples, [...every].sort(), builtIns, addDirs, experts])).digest("hex"),
    folder: dir,
    addDirs,
    clones: repos.map((repo, i) => ({ repo, read: addDirs[i]! })),
    tools,
    builtIns,
    flowchart: true,
    prompts: { grounding: "employee-flowchart-grounding" },
    experts,
    grounding: flowchartGroundingValues(job, [...every, ...builtIns.filter((t) => !every.includes(t))], repos.map((r, i) => `${r.name}: ${addDirs[i]}`)),
  };
}
