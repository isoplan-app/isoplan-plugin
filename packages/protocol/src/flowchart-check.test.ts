import { expect, test } from "vitest";
import { checkFlowchartJob } from "./flowchart-check.js";
import { FlowchartJobSchema, newFlowchartJob, type FlowchartJob, type FlowchartSchedule } from "./flowchart-job.js";
import { FlowchartJobProblemSchema, type FlowchartJobProblem } from "./flowchart-job-problem.js";
import { newFlowchartStep, withTheWaysOutOfItsKind, type FlowchartStep, type FlowchartStepKind } from "./flowchart-steps.js";
import type { FlowchartVariable } from "./flowchart-values.js";

const variables: FlowchartVariable[] = [
  { id: "email", name: "Email", type: "text" },
  { id: "count", name: "Count", type: "number" },
  { id: "sent", name: "Sent", type: "yes-or-no" },
  { id: "template", name: "Template", type: "one-of", options: ["A", "B", "C"] },
  { id: "agencies", name: "Agencies", type: "list" },
  { id: "item", name: "Item", type: "text" },
];

/** A step of `kind` as newFlowchartStep places it, with `fields` over it and its ways out put right. */
const step = (kind: FlowchartStepKind, id: string, fields: Record<string, unknown> = {}) =>
  withTheWaysOutOfItsKind({ ...newFlowchartStep(kind, id), ...fields } as FlowchartStep);
/** An AI step "Give" that gives `outputs`. */
const give = (...outputs: string[]) => step("ai", "give", { title: "Give", brief: "Give them.", outputs });
/** The same step with a way out for failing. */
const failing = (failable: FlowchartStep) => withTheWaysOutOfItsKind({ ...failable, waysOut: [...failable.waysOut, { id: "failed", label: "", to: null }] });

/** Start, then `steps` in a line, each joined to the next by its first way out, with the variables above. */
const jobOf = (steps: FlowchartStep[], change: Partial<FlowchartJob> = {}): FlowchartJob => {
  const line = [step("start", "start"), ...steps];
  line.forEach((each, i) => {
    if (line[i + 1]) each.waysOut[0]!.to = line[i + 1]!.id;
  });
  return FlowchartJobSchema.parse({ ...newFlowchartJob("Outreach"), variables, steps: line, ...change });
};
const scheduled = (schedule: Partial<FlowchartSchedule>) => jobOf([give()], { schedule: { every: "weekday", at: "06:00", ...schedule } });
const on = (stepId: string, field: string, says: string): FlowchartJobProblem => ({ says, step: stepId, field });
const ofTheJob = (field: string, says: string): FlowchartJobProblem => ({ says, field });

const cannotUse = (T: string, X: string) =>
  `"${T}" can't use ${X}. A step can use your own connected tools, your skills, web search, web pages, reading files and subagents, never Isoplan's own tools.`;
const turnOn = (T: string, X: string) =>
  `"${T}" can't list ${X} among its tools. To let it run commands and write files, turn on "Run commands and write files on this computer" under Advanced, and take it out of its tools.`;
const switchOn = (variable: string, ...labels: string[]) =>
  step("switch", "switch", { variable, waysOut: labels.map((label, i) => ({ id: `w${i}`, label, to: null })) });

test.each<[string, FlowchartJob, FlowchartJobProblem, (readonly { name: string }[])?]>([
  ["1 a time that isn't hours and minutes", scheduled({ at: "6am" }), ofTheJob("schedule.at", "Say the time it runs as hours and minutes, such as 06:00.")],
  ["2 a weekly job with no day", scheduled({ every: "week" }), ofTheJob("schedule.on", "Pick the day a weekly job runs on.")],
  ["2 a day on a daily job", scheduled({ every: "day", on: "monday" }), ofTheJob("schedule.on", "Only a weekly job runs on one day.")],
  ["3 a time zone Isoplan doesn't know", scheduled({ timeZone: "Not a zone!" }), ofTheJob("schedule.timeZone", `The time zone "Not a zone!" isn't one Isoplan knows.`)],
  ["4 a start that leads nowhere", jobOf([]), on("start", "waysOut.next", "The start leads nowhere: join it to the first step.")],
  [
    "5 two variables with one name",
    jobOf([give()], { variables: [...variables, { id: "email-again", name: "EMAIL", type: "text" }] }),
    ofTheJob("variables.email-again.name", `Two variables are called "EMAIL": give one another name.`),
  ],
  [
    "6 a one-of with one choice",
    jobOf([give("template")], { variables: [{ id: "template", name: "Template", type: "one-of", options: ["A"] }] }),
    ofTheJob("variables.template.options", `"Template" is one of a list, and needs at least two choices.`),
  ],
  [
    "6 a one-of with a choice twice",
    jobOf([give("template")], { variables: [{ id: "template", name: "Template", type: "one-of", options: ["A", "B", "A"] }] }),
    ofTheJob("variables.template.options", `"Template" has the choice "A" twice.`),
  ],
  ["7 a variable the job no longer has", jobOf([give("gone")]), on("give", "outputs.0", `"Give" uses a variable the job no longer has.`)],
  ["8 a variable no step gives", jobOf([step("ai", "use", { brief: "Use it.", inputs: ["email"] })]), on("use", "inputs.0", `"AI step" takes "Email", which no step gives.`)],
  ["9 an AI step with no brief", jobOf([step("ai", "blank")]), on("blank", "brief", `"AI step" needs a brief: what it should do.`)],
  ["10 a tool no step may use", jobOf([step("ai", "give", { title: "Give", brief: "Go.", tools: ["mcp__isoplan__ask_expert"] })]), on("give", "tools.0", cannotUse("Give", "ask expert (Isoplan)"))],
  ["10 a tool that runs commands, listed by an AI step", jobOf([step("ai", "give", { title: "Give", brief: "Go.", tools: ["Bash"] })]), on("give", "tools.0", turnOn("Give", "Running commands"))],
  [
    "10 a tool that writes files, listed by an AI step that already runs commands and writes files",
    jobOf([step("ai", "give", { title: "Give", brief: "Go.", tools: ["Edit"], runsCommandsAndWritesFiles: true })]),
    on("give", "tools.0", `"Give" can already run commands and write files, so take Editing files out of its tools.`),
  ],
  [
    "11 a tool that isn't connected on the computer",
    jobOf([step("ai", "give", { title: "Give", brief: "Go.", tools: ["mcp__claude_ai_Gmail__send_message"] })]),
    on("give", "tools.0", `"Give" uses send message (Gmail), which isn't connected on the computer it runs on.`),
    [],
  ],
  ["12 a tool listed twice", jobOf([step("ai", "give", { title: "Give", brief: "Go.", tools: ["WebSearch", "WebSearch"] })]), on("give", "tools.1", `"Give" lists Web search twice.`)],
  [
    "12 an expert listed twice",
    jobOf([step("ai", "give", { title: "Give", brief: "Go.", experts: ["outreach-copy", "outreach-copy"] })]),
    on("give", "experts.1", `"Give" lists Outreach Copy Expert twice.`),
  ],
  [
    "13 an expert that isn't an expert's key",
    jobOf([step("ai", "give", { title: "Give", brief: "Go.", experts: ["Not A Key"] })]),
    on("give", "experts.0", `"Give" names "Not A Key" as an expert, which isn't an expert's key.`),
  ],
  [
    "14 why it failed given in a variable that isn't text",
    jobOf([{ ...failing(give()), givesWhyItFailed: "count" } as FlowchartStep]),
    on("give", "givesWhyItFailed", `"Give" gives why it failed in "Count", which isn't text.`),
  ],
  ["15 a tool step with no tool", jobOf([step("tool", "use")]), on("use", "tool", `"Tool step" needs a tool: pick the one it uses.`)],
  ["16 a tool step with a tool no step may use", jobOf([step("tool", "use", { tool: "Write" })]), on("use", "tool", cannotUse("Tool step", "Writing files"))],
  [
    "17 a tool step's input with nothing going in",
    jobOf([step("tool", "use", { tool: "mcp__attio__create-note", inputs: [{ name: "content" }] })]),
    on("use", "inputs.0.from", `"Tool step": say what goes into "content".`),
  ],
  [
    "18 a tool step with two inputs of one name",
    jobOf([step("tool", "use", { tool: "mcp__attio__create-note", inputs: [{ name: "content", from: { fixed: "a" } }, { name: "content", from: { fixed: "b" } }] })]),
    on("use", "inputs.1.name", `"Tool step" has two inputs called "content".`),
  ],
  [
    "19 a review step that lets a variable be changed without showing it",
    jobOf([step("review", "ask", { canChange: ["email"] }), step("ai", "use", { brief: "Use it.", inputs: ["email"] })]),
    on("ask", "canChange.0", `"Review step" lets "Email" be changed without showing it.`),
  ],
  ["19 a review step that shows a variable twice", jobOf([give("email"), step("review", "ask", { shows: ["email", "email"] })]), on("ask", "shows.1", `"Review step" lists "Email" twice.`)],
  [
    "19 a review step that lets a variable be changed twice",
    jobOf([step("review", "ask", { shows: ["email"], canChange: ["email", "email"] })]),
    on("ask", "canChange.1", `"Review step" lists "Email" twice.`),
  ],
  ["20 a review step with no answer", jobOf([step("review", "ask", { waysOut: [], correctionOn: [] })]), on("ask", "waysOut", `"Review step" needs at least one answer its owner can pick.`)],
  [
    "21 a review step's answer with no name",
    jobOf([step("review", "ask", { waysOut: [{ id: "approve", label: " ", to: null }], correctionOn: [] })]),
    on("ask", "waysOut.approve", `"Review step": give each of its answers a name.`),
  ],
  ["22 a correction on an answer it doesn't have", jobOf([step("review", "ask", { correctionOn: ["redo"] })]), on("ask", "correctionOn.0", `"Review step" asks for a correction on an answer it doesn't have.`)],
  [
    "23 its owner's answer given in a variable that isn't text",
    jobOf([step("review", "ask", { givesTheAnswer: "count" })]),
    on("ask", "givesTheAnswer", `"Review step" gives its owner's answer in "Count", which isn't text.`),
  ],
  ["24 an if/else with no variable", jobOf([step("if-else", "test")]), on("test", "variable", `"If/else" needs the variable it tests.`)],
  ["25 an if/else with nothing to compare with", jobOf([give("email"), step("if-else", "test", { variable: "email" })]), on("test", "with", `"If/else" needs something to compare "Email" with.`)],
  [
    "26 a number test on what isn't a number",
    jobOf([give("email"), step("if-else", "test", { variable: "email", test: "is-more-than", with: { fixed: 3 } })]),
    on("test", "test", `"If/else" compares "Email" as a number, but it isn't one.`),
  ],
  [
    "27 a yes-or-no tested against something else",
    jobOf([give("sent"), step("if-else", "test", { variable: "sent", with: { fixed: "yes" } })]),
    on("test", "with", `"If/else" tests "Sent", which is yes or no, against something else.`),
  ],
  [
    "27 a one-of tested against what isn't one of its choices",
    jobOf([give("template"), step("if-else", "test", { variable: "template", with: { fixed: "D" } })]),
    on("test", "with", `"If/else" tests "Template" against "D", which isn't one of its choices.`),
  ],
  [
    "28 a list tested for anything but being empty",
    jobOf([give("agencies"), step("if-else", "test", { variable: "agencies", with: { fixed: "x" } })]),
    on("test", "test", `"If/else" can only test whether "Agencies" is empty, since it is a list.`),
  ],
  ["29 a switch with no variable", jobOf([step("switch", "switch", { waysOut: [{ id: "a", label: "A", to: null }] })]), on("switch", "variable", `"Switch" needs the variable it matches.`)],
  ["29 a switch on a list", jobOf([give("agencies"), switchOn("agencies", "x")]), on("switch", "variable", `"Switch" matches "Agencies", which is a list.`)],
  ["30 a switch with nothing to match", jobOf([give("email"), switchOn("email")]), on("switch", "waysOut", `"Switch" needs at least one value to match.`)],
  ["30 a switch's way out with no value", jobOf([give("email"), switchOn("email", "a", "")]), on("switch", "waysOut", `"Switch": give each of its ways out the value it matches.`)],
  ["30 a switch matching one value twice", jobOf([give("email"), switchOn("email", "a", "a")]), on("switch", "waysOut", `"Switch" matches "a" twice.`)],
  ["31 a switch matching what a one-of can never be", jobOf([give("template"), switchOn("template", "A", "D")]), on("switch", "waysOut.w1", `"Switch" matches "D", which "Template" can never be.`)],
  ["32 a for each with no list", jobOf([step("for-each", "each", { each: "item" })]), on("each", "list", `"For each" needs a list to go through.`)],
  ["32 a for each through what isn't a list", jobOf([give("email"), step("for-each", "each", { list: "email", each: "item" })]), on("each", "list", `"For each" goes through "Email", which isn't a list.`)],
  ["33 a for each with nothing to give each one as", jobOf([give("agencies"), step("for-each", "each", { list: "agencies" })]), on("each", "each", `"For each": name the variable each one is given as.`)],
  ["33 a for each giving each one as what isn't text", jobOf([give("agencies"), step("for-each", "each", { list: "agencies", each: "count" })]), on("each", "each", `"For each" gives each one as "Count", which isn't text.`)],
  ["34 a counter with nothing to count in", jobOf([step("counter", "count")]), on("count", "counts", `"Counter" needs the variable it counts in.`)],
  ["34 a counter counting in what isn't a number", jobOf([step("counter", "count", { counts: "email" })]), on("count", "counts", `"Counter" counts in "Email", which isn't a number.`)],
  [
    "35 a feedback step with no correction",
    jobOf([give("email"), step("feedback", "learn", { whatWasCorrected: ["email"], improves: ["give"] })]),
    on("learn", "correction", `"Feedback step" needs the correction it learns from.`),
  ],
  [
    "35 a feedback step learning from what isn't text",
    jobOf([give("email", "count"), step("feedback", "learn", { correction: "count", whatWasCorrected: ["email"], improves: ["give"] })]),
    on("learn", "correction", `"Feedback step" learns from "Count", which isn't text.`),
  ],
  [
    "36 a feedback step with nothing corrected",
    jobOf([give("email"), step("feedback", "learn", { correction: "email", improves: ["give"] })]),
    on("learn", "whatWasCorrected", `"Feedback step" needs what was corrected.`),
  ],
  [
    "37 a feedback step improving nothing",
    jobOf([give("email"), step("feedback", "learn", { correction: "email", whatWasCorrected: ["email"] })]),
    on("learn", "improves", `"Feedback step" needs the AI step it improves.`),
  ],
  [
    "37 a feedback step improving a step that is gone",
    jobOf([give("email"), step("feedback", "learn", { correction: "email", whatWasCorrected: ["email"], improves: ["gone"] })]),
    on("learn", "improves.0", `"Feedback step" improves a step the job no longer has.`),
  ],
  [
    "37 a feedback step improving a step that isn't an AI step",
    jobOf([give("email"), step("feedback", "learn", { correction: "email", whatWasCorrected: ["email"], improves: ["start"] })]),
    on("learn", "improves.0", `"Feedback step" improves "Start", which isn't an AI step.`),
  ],
  ["38 a key with no parts", jobOf([step("get", "get")]), on("get", "key", `"Get" needs a key.`)],
  ["39 a key built from a list", jobOf([give("agencies"), step("get", "get", { key: [{ variable: "agencies" }] })]), on("get", "key.0", `"Get" builds its key from "Agencies", which is a list.`)],
  [
    "40 whether it found a value given in what isn't yes or no",
    jobOf([step("get", "get", { key: [{ text: "k" }], givesWhetherFound: "email" })]),
    on("get", "givesWhetherFound", `"Get" says whether it found a value in "Email", which isn't yes or no.`),
  ],
  ["41 a set with no value", jobOf([step("set", "set", { key: [{ text: "k" }] })]), on("set", "value", `"Set" needs the value it stores.`)],
  [
    "42 an add of what isn't a number",
    jobOf([give("email"), step("set", "set", { key: [{ text: "k" }], how: "add", value: { variable: "email" } })]),
    on("set", "value", `"Set" adds to a number, but "Email" isn't one.`),
  ],
])("row %s is that problem alone", (_, job, problem, tools) => {
  const problems = checkFlowchartJob(job, tools);
  expect(problems).toEqual([problem]);
  expect(FlowchartJobProblemSchema.parse(problem)).toEqual(problem);
});

/** Give an email, ask its owner about it, then send it from Gmail. */
const runnable = () =>
  jobOf([
    give("email"),
    step("review", "ask", { shows: ["email"], canChange: ["email"] }),
    step("tool", "send", { tool: "mcp__claude_ai_Gmail__send_message", inputs: [{ name: "body", from: { variable: "email" } }] }),
  ]);

test("a small job that can run has no problems, with or without the computer's tools", () => {
  expect(checkFlowchartJob(runnable())).toEqual([]);
  expect(checkFlowchartJob(runnable(), [{ name: "mcp__claude_ai_Gmail__send_message", from: "Gmail" }])).toEqual([]);
});

test("a tool that isn't connected is a problem only when the computer's list is given", () => {
  expect(checkFlowchartJob(runnable(), [])).toEqual([on("send", "tool", `"Tool step" uses send message (Gmail), which isn't connected on the computer it runs on.`)]);
});

test("a job that sends with no review step, and a review step that shows nothing, are not problems", () => {
  const send = step("tool", "send", { tool: "mcp__claude_ai_Gmail__send_message", inputs: [{ name: "body", from: { fixed: "Hello" } }] });
  expect(checkFlowchartJob(jobOf([send]))).toEqual([]);
  expect(checkFlowchartJob(jobOf([step("review", "ask"), send]))).toEqual([]);
});

test("a review step that shows and can change a variable no other step gives is not a problem", () => {
  expect(checkFlowchartJob(jobOf([step("review", "ask", { shows: ["email"], canChange: ["email"] })]))).toEqual([]);
});

test("an AI step that runs commands and writes files by its setting is not a problem", () => {
  expect(checkFlowchartJob(jobOf([step("ai", "build", { brief: "Build it.", runsCommandsAndWritesFiles: true })]))).toEqual([]);
});

test("a half-made step no arrow reaches is never checked", () => {
  const job = runnable();
  expect(checkFlowchartJob({ ...job, steps: [...job.steps, step("ai", "unjoined", { tools: ["Bash"], inputs: ["gone"] })] })).toEqual([]);
});

test("an arrow going back, and a way out with no arrow, are not problems", () => {
  const job = jobOf([step("counter", "count", { counts: "count" }), step("if-else", "again", { variable: "count", test: "is-less-than", with: { fixed: 3 } })]);
  job.steps[2]!.waysOut[0]!.to = "count";
  expect(checkFlowchartJob(job)).toEqual([]);
});

test("the job's own problems come first, then each step a run can reach in the job's order, each in its fields' order", () => {
  const job = jobOf([step("ai", "first", { tools: ["Bash"], inputs: ["gone"] }), step("counter", "second")], { schedule: { every: "week", at: "6am" } });
  expect(checkFlowchartJob(job).map(({ step: stepId, field }) => `${stepId ?? "job"} ${field}`)).toEqual([
    "job schedule.at",
    "job schedule.on",
    "first brief",
    "first inputs.0",
    "first tools.0",
    "second counts",
  ]);
});

test("the same job gives the same list", () => {
  const job = jobOf([step("ai", "first", { tools: ["Bash", "Skill(outreach)"] }), step("tool", "second")]);
  expect(checkFlowchartJob(job, [])).toEqual(checkFlowchartJob(structuredClone(job), []));
});

test("no problem names a tool by its code name", () => {
  const tools = ["mcp__attio__search-records", "Skill(outreach)", "Write", "mcp__claude_ai_Gmail__send_message", "WebFetch"];
  const job = jobOf([step("ai", "use", { brief: "Go.", tools: [...tools, ...tools] }), step("tool", "send", { tool: "Bash" })]);
  const says = checkFlowchartJob(job, []).map((problem) => problem.says);
  expect(says).toHaveLength(10);
  for (const tool of tools) for (const words of says) expect(words).not.toContain(tool);
});

test("every problem fits, with the longest title and tool name a step may hold", () => {
  const title = "T".repeat(120);
  const job = jobOf([step("ai", "use", { title, brief: "Go.", tools: ["x".repeat(200)] })]);
  const problems = checkFlowchartJob(job);
  expect(problems).toHaveLength(1);
  expect(FlowchartJobProblemSchema.safeParse(problems[0]).success).toBe(true);
});
