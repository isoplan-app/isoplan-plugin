import type { ConnectedTool } from "./connected-tool.js";
import type { FlowchartJob } from "./flowchart-job.js";
import type { FlowchartJobProblem } from "./flowchart-job-problem.js";
import { stepsARunCanReach, stepsThatGiveEachVariable } from "./flowchart-reach.js";
import type { FlowchartStep } from "./flowchart-steps.js";
import type { FlowchartVariable } from "./flowchart-values.js";

// What every part of checkFlowchartJob reads about the job, and the pieces of its words.

/** What the check's parts read: the job, its variables and steps by id, the steps a run can reach, who gives each variable, and the computer's tools when known. */
export type CheckContext = {
  job: FlowchartJob;
  variables: Map<string, FlowchartVariable>;
  steps: Map<string, FlowchartStep>;
  reachable: Set<string>;
  givers: Map<string, string[]>;
  toolsOnTheComputer: readonly ConnectedTool[] | undefined;
};

export function checkContext(job: FlowchartJob, toolsOnTheComputer: readonly ConnectedTool[] | undefined): CheckContext {
  const reachable = stepsARunCanReach(job);
  return {
    job,
    variables: new Map(job.variables.map((variable) => [variable.id, variable])),
    steps: new Map(job.steps.map((step) => [step.id, step])),
    reachable,
    givers: stepsThatGiveEachVariable(job, reachable),
    toolsOnTheComputer,
  };
}

/** The longest piece of a person's text a problem quotes, so every problem fits FlowchartJobProblemSchema. */
const MAX_QUOTED_LENGTH = 120;

/** A person's text as a problem quotes it, cut to fit. */
export const quoted = (text: string) => `"${text.length > MAX_QUOTED_LENGTH ? `${text.slice(0, MAX_QUOTED_LENGTH - 1)}…` : text}"`;

/** A text as a problem names it, cut to fit, without quotes (a tool's name in words). */
export const named = (text: string) => quoted(text).slice(1, -1);

/** An expert as people read it: its key's words capitalised, then "Expert" (`outreach-copy`: "Outreach Copy Expert"). */
export const expertNameInWords = (key: string) => `${key.split("-").filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ")} Expert`;

/** A problem on `step`, at `field`. */
export const problemOn = (step: FlowchartStep, field: string, says: string): FlowchartJobProblem => ({ says, step: step.id, field });
