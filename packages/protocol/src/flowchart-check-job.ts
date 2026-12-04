import { quoted, type CheckContext } from "./flowchart-check-context.js";
import type { FlowchartJobProblem } from "./flowchart-job-problem.js";
import { variablesEachStepGives, variablesEachStepReads } from "./flowchart-reach.js";
import { JobScheduleSchema } from "./messages.js";

// The check's part for the job's own problems: its schedule, and its variables' names and choices.

function scheduleProblems({ job }: CheckContext): FlowchartJobProblem[] {
  const { schedule } = job;
  const problems: FlowchartJobProblem[] = [];
  if (!JobScheduleSchema.shape.at.safeParse(schedule.at).success) {
    problems.push({ says: "Say the time it runs as hours and minutes, such as 06:00.", field: "schedule.at" });
  }
  const day = JobScheduleSchema.safeParse({ every: schedule.every, at: "00:00", on: schedule.on });
  if (day.error?.issues.some((issue) => issue.path[0] === "on")) {
    problems.push({ says: schedule.every === "week" ? "Pick the day a weekly job runs on." : "Only a weekly job runs on one day.", field: "schedule.on" });
  }
  if (schedule.timeZone !== undefined && !JobScheduleSchema.shape.timeZone.safeParse(schedule.timeZone).success) {
    problems.push({ says: `The time zone ${quoted(schedule.timeZone)} isn't one Isoplan knows.`, field: "schedule.timeZone" });
  }
  return problems;
}

function variableProblems({ job, steps, reachable }: CheckContext): FlowchartJobProblem[] {
  const used = new Set<string>();
  for (const id of reachable) {
    const step = steps.get(id)!;
    for (const { variable } of [...variablesEachStepReads(step), ...variablesEachStepGives(step)]) used.add(variable);
  }
  const problems: FlowchartJobProblem[] = [];
  const names = new Set<string>();
  for (const variable of job.variables) {
    const name = variable.name.toLowerCase();
    if (names.has(name)) problems.push({ says: `Two variables are called ${quoted(variable.name)}: give one another name.`, field: `variables.${variable.id}.name` });
    names.add(name);
    if (variable.type !== "one-of" || !used.has(variable.id)) continue;
    const field = `variables.${variable.id}.options`;
    const options = variable.options ?? [];
    if (options.length < 2) problems.push({ says: `${quoted(variable.name)} is one of a list, and needs at least two choices.`, field });
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const option of options) {
      if (seen.has(option) && !twice.has(option)) {
        problems.push({ says: `${quoted(variable.name)} has the choice ${quoted(option)} twice.`, field });
        twice.add(option);
      }
      seen.add(option);
    }
  }
  return problems;
}

/** The job's own problems: its schedule first, then its variables, in their order. */
export function jobProblems(context: CheckContext): FlowchartJobProblem[] {
  return [...scheduleProblems(context), ...variableProblems(context)];
}
