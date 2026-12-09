// The employee builder's tools as an agent sees them (isoplan-app#456): their names, descriptions and
// input schemas, fixed text, the same bytes in every session. builder-tools.ts calls them; the
// runner's local MCP endpoint lists them for the builder's own session (employee-tools.ts), and the
// hooks module registers them in any other session connected to an office that takes the builder
// (hooks/builder-tools-register.ts). Types only from the protocol, so the hooks module's bundle
// stays without it.

import type { EmployeeBuilderAsk } from "@isoplan/protocol";

export type BuilderTool = EmployeeBuilderAsk["tool"];

/** The asks that name no employee. */
export const ABOUT_NO_EMPLOYEE: ReadonlySet<BuilderTool> = new Set(["list-employees", "make-employee", "list-job-templates"]);

const EMPLOYEE = { type: "string", description: "The employee's id, from list_employees. Leave it out in the employee builder, where it is the employee being built." };
const REV = { type: "integer", minimum: 0, description: "The rev of your unsaved changes, from read_job or your last change." };

/** One tool's definition, as `tools/list` gives it. */
const tool = (ask: BuilderTool, description: string, properties: Record<string, object> = {}, required: string[] = []) => ({
  name: ask.replaceAll("-", "_"),
  description,
  inputSchema: { type: "object", properties: ABOUT_NO_EMPLOYEE.has(ask) ? properties : { employee: EMPLOYEE, ...properties }, required, additionalProperties: false },
});

/** The fourteen tools, in a fixed order: the same bytes for every session. */
export const BUILDER_TOOLS = [
  tool("list-employees", "The employees you may change, in every office of this server, with their ids, and the offices you may make one in."),
  tool("make-employee", "Make a new employee, off and with nothing saved, owned by you and running on this computer. Its job starts as a start step alone, as your unsaved changes at rev 0.", {
    name: { type: "string", description: "Its name, as people read it. Its key is made from it once and never changes." },
    office: { type: "string", description: "The office's id, from list_employees." },
  }, ["name", "office"]),
  tool("list-job-templates", "The job templates the office has: each one's id, name and what it does."),
  tool("start-from-job-template", "Replace your unsaved changes with a job template's flowchart. Gives the template's stages, and what is missing until each stage is settled.", {
    rev: REV,
    template: { type: "string", description: "The job template's id, from list_job_templates." },
  }, ["rev", "template"]),
  tool("read-job", "Read the job as you have it: your unsaved changes, else the latest save, with its rev, whether it is on, the latest save, what is missing, and the defaults of the computer it runs on. Read it before you change it."),
  tool(
    "change-job",
    "Make one change to your unsaved changes at rev, and get the new rev, the steps it changed and what is missing. The person sees each change marked until they save or discard. One operation, by `op`: " +
      "add-step { step, from?: { step, wayOut } } (a new step with a new id; `from` joins that way out to it); " +
      "change-step { step } (replaces the step with the same id whole; leave out waysOut to keep its ways out); " +
      "remove-step { step: id }; join-way-out { step, wayOut, to }; unjoin-way-out { step, wayOut }; " +
      "add-variable { variable: { id, name, type } }; change-variable { variable }; remove-variable { variable: id }; " +
      "add-section { section: { id, title } }; rename-section { section: id, title }; remove-section { section: id }; " +
      "change-job-settings { settings: any of name, whatItDoes, schedule, rules, examples, limits }. " +
      "A step is written as read_job shows one, with a kind of start, ai, tool, review, if-else, switch, for-each, counter, feedback, get, set or remove.",
    { rev: REV, operation: { type: "object", description: "The change, by `op`, with that operation's fields.", additionalProperties: true } },
    ["rev", "operation"],
  ),
  tool("check-job", "What is missing before the job can run, with the tools of the computer it runs on, in the words the builder shows. An empty list means it can run."),
  tool("list-tools", "The tools connected on the computer the employee runs on, by the name a tool step or an AI step gives them. Pick from these by name."),
  tool("save", "Save your unsaved changes as the job the employee runs. Only when the person tells you to. Refused when it can't run yet, or when someone saved since your changes started, unless `over` names that save.", {
    over: { type: "string", description: "The latest save's id, to save over it." },
  }),
  tool("set-on", "Turn the employee on or off. Only when the person tells you to.", { on: { type: "boolean" } }, ["on"]),
  tool("start-trial-run", "Start a trial run of your unsaved changes: it sends and changes nothing outside, except through a tool step set to do it. Its owner's alone, and only when they tell you to.", {
    firstOfEachList: { type: "integer", minimum: 1, description: "How many of each list it goes through." },
    stepsInTrialRun: { type: "object", description: "What each AI and tool step does, by its id: do-it or only-show.", additionalProperties: { type: "string", enum: ["do-it", "only-show"] } },
  }),
  tool("run-now", "Run the saved job now, for real. Its owner's alone, and only when they tell you to."),
  tool("read-run-record", "Read a run's record: the latest run, or `run`, and its piece `n` of lines.", {
    run: { type: "string", description: "The run's id; leave it out for the latest." },
    n: { type: "integer", minimum: 0, description: "Which piece of its lines, from 0." },
  }),
  tool("say-stage", "Show the person, beside the conversation, the job template's stages as you have them now: each one on or settled, with a line on where it stands.", {
    stages: {
      type: "array",
      items: { type: "object", properties: { stage: { type: "string" }, state: { type: "string", enum: ["on", "settled"] }, says: { type: "string" } }, required: ["stage", "state"], additionalProperties: false },
    },
  }, ["stages"]),
];
