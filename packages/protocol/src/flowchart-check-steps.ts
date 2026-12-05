import { expertNameInWords, named, problemOn, quoted, type CheckContext } from "./flowchart-check-context.js";
import { WAY_OUT } from "./flowchart-ids.js";
import type { FlowchartJobProblem } from "./flowchart-job-problem.js";
import type { FlowchartStep } from "./flowchart-steps.js";
import { TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES } from "./flowchart-steps-ai-and-tool.js";
import { ExpertNameSchema, JOB_BUILT_IN_TOOLS, JobToolSchema } from "./messages.js";
import { toolNameInWords } from "./tool-name-in-words.js";

// The check's part for each kind's own fields: what a step must have filled in, its tools and its
// experts, and its ways out.

const BUILT_IN: ReadonlySet<string> = new Set(JOB_BUILT_IN_TOOLS);
const RUN_COMMANDS_OR_WRITE_FILES: ReadonlySet<string> = new Set(TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES);

/** The words for a tool no step may list (JobToolSchema refuses it). */
const cannotUse = (T: string, tool: string) =>
  `${T} can't use ${named(toolNameInWords(tool))}. A step can use your own connected tools, your skills, web search, web pages, reading files and subagents, never Isoplan's own tools.`;

/** The words for an AI step that lists a tool that runs commands or writes files: its setting is the one way in. */
const turnOnRunCommandsAndWriteFiles = (T: string, tool: string, alreadyOn: boolean) =>
  alreadyOn
    ? `${T} can already run commands and write files, so take ${named(toolNameInWords(tool))} out of its tools.`
    : `${T} can't list ${named(toolNameInWords(tool))} among its tools. To let it run commands and write files, turn on "Run commands and write files on this computer" under Advanced, and take it out of its tools.`;

/** The problems with `step`'s own fields, in no set order: checkFlowchartJob puts them in its fields' order. */
export function stepFieldProblems(context: CheckContext, step: FlowchartStep): FlowchartJobProblem[] {
  const T = quoted(step.title);
  const problems: FlowchartJobProblem[] = [];
  const add = (field: string, says: string) => problems.push(problemOn(step, field, says));
  const variableName = (id: string | undefined) => (id === undefined ? undefined : context.variables.get(id)?.name);
  /** Refused, or not connected on the computer when its list is known. */
  const checkTool = (field: string, tool: string) => {
    const { toolsOnTheComputer } = context;
    if (!JobToolSchema.safeParse(tool).success) add(field, cannotUse(T, tool));
    else if (toolsOnTheComputer !== undefined && !BUILT_IN.has(tool) && !toolsOnTheComputer.some((onTheComputer) => onTheComputer.name === tool)) {
      add(field, `${T} uses ${named(toolNameInWords(tool))}, which isn't connected on the computer it runs on.`);
    }
  };

  switch (step.kind) {
    case "start":
      if (step.waysOut[0]?.to === null) add(`waysOut.${WAY_OUT.next}`, "The start leads nowhere: join it to the first step.");
      break;
    case "ai": {
      if (step.brief.trim() === "") add("brief", `${T} needs a brief: what it should do.`);
      const tools = new Set<string>();
      step.tools.forEach((tool, i) => {
        if (tools.has(tool)) add(`tools.${i}`, `${T} lists ${named(toolNameInWords(tool))} twice.`);
        else if (RUN_COMMANDS_OR_WRITE_FILES.has(tool)) add(`tools.${i}`, turnOnRunCommandsAndWriteFiles(T, tool, step.runsCommandsAndWritesFiles === true));
        else checkTool(`tools.${i}`, tool);
        tools.add(tool);
      });
      const experts = new Set<string>();
      step.experts.forEach((expert, i) => {
        if (!ExpertNameSchema.safeParse(expert).success) add(`experts.${i}`, `${T} names ${quoted(expert)} as an expert, which isn't an expert's key.`);
        else if (experts.has(expert)) add(`experts.${i}`, `${T} lists ${named(expertNameInWords(expert))} twice.`);
        experts.add(expert);
      });
      break;
    }
    case "tool": {
      if (step.tool === undefined) add("tool", `${T} needs a tool: pick the one it uses.`);
      else checkTool("tool", step.tool);
      const names = new Set<string>();
      step.inputs.forEach((input, i) => {
        if (names.has(input.name)) add(`inputs.${i}.name`, `${T} has two inputs called ${quoted(input.name)}.`);
        names.add(input.name);
        if (input.from === undefined) add(`inputs.${i}.from`, `${T}: say what goes into ${quoted(input.name)}.`);
      });
      break;
    }
    case "review": {
      // EmployeeReviewWaitingMessageSchema names each variable once in `shows` and in `canChange`.
      const shown = new Set<string>();
      step.shows.forEach((id, i) => {
        const V = variableName(id);
        if (V !== undefined && shown.has(id)) add(`shows.${i}`, `${T} lists ${quoted(V)} twice.`);
        shown.add(id);
      });
      const changeable = new Set<string>();
      step.canChange.forEach((id, i) => {
        const V = variableName(id);
        if (V !== undefined && changeable.has(id)) add(`canChange.${i}`, `${T} lists ${quoted(V)} twice.`);
        else if (V !== undefined && !step.shows.includes(id)) add(`canChange.${i}`, `${T} lets ${quoted(V)} be changed without showing it.`);
        changeable.add(id);
      });
      const answers = step.waysOut.filter((wayOut) => wayOut.id !== WAY_OUT.noAnswer);
      if (answers.length === 0) add("waysOut", `${T} needs at least one answer its owner can pick.`);
      for (const answer of answers) if (answer.label.trim() === "") add(`waysOut.${answer.id}`, `${T}: give each of its answers a name.`);
      step.correctionOn.forEach((id, i) => {
        if (!answers.some((answer) => answer.id === id)) add(`correctionOn.${i}`, `${T} asks for a correction on an answer it doesn't have.`);
      });
      break;
    }
    case "if-else": {
      if (step.variable === undefined) add("variable", `${T} needs the variable it tests.`);
      const V = variableName(step.variable);
      if (V !== undefined && step.with === undefined && step.test !== "is-empty") add("with", `${T} needs something to compare ${quoted(V)} with.`);
      break;
    }
    case "switch": {
      if (step.variable === undefined) add("variable", `${T} needs the variable it matches.`);
      const own = step.waysOut.filter((wayOut) => wayOut.id !== WAY_OUT.otherwise);
      if (own.length === 0) add("waysOut", `${T} needs at least one value to match.`);
      if (own.some((wayOut) => wayOut.label.trim() === "")) add("waysOut", `${T}: give each of its ways out the value it matches.`);
      const labels = new Set<string>();
      const twice = new Set<string>();
      for (const { label } of own) {
        if (labels.has(label) && !twice.has(label) && label.trim() !== "") {
          add("waysOut", `${T} matches ${quoted(label)} twice.`);
          twice.add(label);
        }
        labels.add(label);
      }
      break;
    }
    case "for-each":
      if (step.list === undefined) add("list", `${T} needs a list to go through.`);
      if (step.each === undefined) add("each", `${T}: name the variable each one is given as.`);
      break;
    case "counter":
      if (step.counts === undefined) add("counts", `${T} needs the variable it counts in.`);
      break;
    case "feedback": {
      if (step.correction === undefined) add("correction", `${T} needs the correction it learns from.`);
      if (step.whatWasCorrected.length === 0) add("whatWasCorrected", `${T} needs what was corrected.`);
      if (step.improves.length === 0) add("improves", `${T} needs the AI step it improves.`);
      step.improves.forEach((id, i) => {
        const improved = context.steps.get(id);
        if (improved === undefined) add(`improves.${i}`, `${T} improves a step the job no longer has.`);
        else if (improved.kind !== "ai") add(`improves.${i}`, `${T} improves ${quoted(improved.title)}, which isn't an AI step.`);
      });
      break;
    }
    case "get":
    case "set":
    case "remove":
      if (step.key.length === 0) add("key", `${T} needs a key.`);
      if (step.kind === "set" && step.value === undefined) add("value", `${T} needs the value it stores.`);
      break;
  }
  return problems;
}
