// Starting from the outreach job template end to end with real Claude Code (isoplan-app#457), in the
// rig builder-employee-outreach-fixture.ts sets up. The stand-in Messages API plays the employee
// builder's agent as its system prompt says: on the instruction the first screen sends, it starts from
// the job template and fills every field it can at once, then asks only what the job can't be built
// without (where to look and who qualifies); the person's answer is filled in at once too, with no
// stage-by-stage talk and no yes asked for. The stand-in office answers its asks with the
// protocol's own applyFlowchartJobOperation and checkFlowchartJob, and starts it from the outreach
// flowchart with every field a stage fills cleared, as isoplan-app's job-templates.ts does. Then the
// office's Try starts a trial run of the job the conversation ended in, on the same computer.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  applyFlowchartJobOperation,
  checkFlowchartJob,
  EmployeeBuilderAnswerMessageSchema,
  FlowchartJobSchema,
  newFlowchartJob,
  outreachFlowchartJob,
  PROTOCOL_VERSION,
  whatAStepDoesInATrialRun,
  type ConnectedTool,
  type DrivenMessage,
  type EmployeeBuilderAnswer,
  type EmployeeBuilderAnswerMessage,
  type EmployeeBuilderRefusal,
  type EmployeeBuilderRequestMessage,
  type FlowchartJob,
  type FlowchartJobOperation,
  type JobTemplateStage,
} from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { closeAll, EMPLOYEE, KEY, rig, type Body, type Reply } from "./builder-employee-outreach-fixture.js";
import { EMPLOYEE_BUILDER_MCP_SERVER } from "./builder-session.js";
import { until } from "./employee-fixture.js";
import { SAM, SERVER } from "./expert-stack-fixture.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 480000 });

afterEach(closeAll);

const OFFICE = { id: "team", name: "Fernwood" };
const START = "8a9b0c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d";
const TRIAL = "9b0c1d2e-3f4a-4b5c-9d6e-8f9a0b1c2d3e";
/** The review steps "I'll do this part myself" puts in, in the order of the tool steps they replace. */
const YOURSELF = Array.from({ length: 8 }, (_, i) => `0d1e2f3a-4b5c-4d6e-8f7a-${String(i).padStart(12, "0")}`);

/** The outreach job template as the stand-in office has it: its stages and what each fills, as isoplan-app's job-templates/outreach.json. */
const TEMPLATE = { template: "outreach", name: "Outreach", whatItDoes: "Finds companies to write to, writes each a first email for you to approve, and follows up on the ones that don't reply." };
const stage = (name: string, fills: JobTemplateStage["fills"]): JobTemplateStage => ({ stage: name, mustSettle: `What ${name.toLowerCase()} is, for this person.`, howToHelp: "Talk it through with them, then fill what this stage fills.", fills });
const STAGES: JobTemplateStage[] = [
  stage("Where to look", [{ step: "find-agencies", field: "brief" }]),
  stage("Who qualifies", [{ step: "does-it-qualify", field: "brief" }]),
  stage("How you write", [
    { step: "write-the-email", field: "brief" },
    { step: "write-the-follow-up", field: "brief" },
  ]),
  stage(
    "Your tools",
    ["send-it-from-gmail", "record-it-in-attio", "mark-it-lost", "mark-it-replied", "put-it-on-hold", "send-the-follow-up", "record-the-follow-up", "mark-it-no-reply"].map((step) => ({ step, field: "tool" })),
  ),
  stage("How much and when", [
    { field: "schedule.at" },
    ...["checked-at-most-100", "emails-ready-under-20", "four-working-days-gone", "ten-working-days-since-the-follow-up"].map((step) => ({ step, field: "with" })),
  ]),
];

/** The outreach flowchart with every field a stage fills cleared: left out, or "" where the job needs the text. */
function jobTemplateStart(): FlowchartJob {
  const job = outreachFlowchartJob();
  for (const { step, field } of STAGES.flatMap((s) => s.fills)) {
    const parts = field.split(".");
    const key = parts.pop()!;
    const holder = parts.reduce<Record<string, unknown>>((at, part) => at[part] as Record<string, unknown>, (step === undefined ? job : job.steps.find((s) => s.id === step)!) as Record<string, unknown>);
    const was = holder[key];
    delete holder[key];
    if (!FlowchartJobSchema.safeParse(job).success) holder[key] = "";
    expect(was).toBeDefined();
  }
  return FlowchartJobSchema.parse(job);
}

/** The stages the agent fills in its first turn from its best reading and defaults, and the ones it can't fill until the person says. */
const BUILT_AT_ONCE = ["How you write", "Your tools", "How much and when"];
const ONLY_THEY_KNOW = ["Where to look", "Who qualifies"];
const START_FROM = `Start from the job template ${TEMPLATE.name} (${TEMPLATE.template})`;
const ASKED = "I built your outreach job: it writes short, friendly first emails, runs every weekday at 07:00 and gets up to 20 ready a run.\n\n**Where should it look, and who is worth writing to?**";
/** The person's one answer, all the agent asked for. */
const ANSWER = "Web agencies in Leeds, then Sheffield, then York. Worth writing to when still trading, not part of a large firm, and more than one person.";
const COMPLETE = "Done: it searches Leeds, Sheffield, then York, and writes only to agencies that qualify. Nothing is missing.";
const BRIEFS: Record<string, string> = {
  "find-agencies":
    "My places, in order: Leeds, Sheffield, York. Take the one after Place reached, or the first when it is empty. Search for web agencies there and leave out any already in my CRM. Give each agency once, as its domain alone, in lowercase and without www, with the place you searched and whether it is the last on my list.",
  "does-it-qualify": "Read this agency's site: it qualifies when it is still trading, isn't part of a large firm, and is more than one person. Say why.",
  "write-the-email":
    "Write it short and friendly, the way I'd say it, with the template after Last template used: B after A, C after B, A after C, and A when it is empty. Open with what caught my eye and its link, ask for a quick call, sign off with my first name, and end with the line on how you found their details.",
  "write-the-follow-up": "Two friendly lines as a reply in the same thread, asking again for a quick call.",
};
/** What each tool step needs, by the name its tool has on any server. */
const DOES: Record<string, string> = {
  "send an email": "send_message",
  "reply in an email thread": "reply",
  "add a company to your CRM, or update it if it is there": "upsert-record",
  "change a company's stage in your CRM": "update-record",
  "add a line to a company in your CRM": "create-note",
};
const lastPart = (tool: string) => tool.split("__").at(-1)!;

const tool = (name: string) => `mcp__${EMPLOYEE_BUILDER_MCP_SERVER}__${name}`;
type Block = Extract<Body["messages"][number]["content"], unknown[]>[number];
const systemOf = (b: Body) => (typeof b.system === "string" ? b.system : (b.system ?? []).flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n"));
const blocksOf = (b: Body) => b.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content));
const textOf = (m: Body["messages"][number]) => (typeof m.content === "string" ? m.content : m.content.flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n"));
const textsOf = (blocks: Block[]) => blocks.flatMap((x) => (x.type === "text" && x.text ? [x.text] : [])).join("\n");
/** A tool result's text: one too large for Claude Code to send is saved to a file, which the agent reads. */
const resultText = (c: Block) => {
  const text = typeof c.content === "string" ? c.content : textsOf((c.content as Block[] | undefined) ?? []);
  const saved = /^<persisted-output>\nOutput too large .*\. Full output saved to: (.+)\n/.exec(text)?.[1];
  if (!saved) return text;
  // Claude Code up to 2.1.340 saves the result's content blocks as JSON; 2.1.341 saves its text as it is.
  const file = fs.readFileSync(saved.trim(), "utf8");
  return file.trimStart().startsWith("[") ? textsOf(JSON.parse(file) as Block[]) : file;
};
/** What the builder's tools said in `b` from message `from` on, in order. */
const builderResults = (b: Body, from = 0) => {
  const builders = new Set(blocksOf(b).flatMap((c) => (c.type === "tool_use" && c.name?.startsWith(tool("")) ? [c.id] : [])));
  return b.messages.slice(from).flatMap((m) => (typeof m.content === "string" ? [] : m.content.flatMap((c) => (c.type === "tool_result" && builders.has(c.tool_use_id) ? [resultText(c)] : []))));
};

/**
 * The employee builder's agent, as the stand-in API plays it: null for every other request. Which of
 * the person's messages it answers says which turn it is, and the builder's tool results since it say
 * how far through that turn it is.
 */
function builderAgent() {
  return (b: Body): Reply | null => {
    if (!systemOf(b).includes("Isoplan's employee builder")) return null;
    // The person's latest message, and what the builder's tools said since it.
    let k = -1;
    let from = 0;
    b.messages.forEach((m, i) => {
      if (m.role === "user" && [START_FROM, ANSWER].some((p) => textOf(m).includes(p))) [k, from] = [k + 1, i];
    });
    const since = builderResults(b, from);
    const results = builderResults(b);
    const rev = Number([...results.join("\n").matchAll(/\brev (\d+)\b/g)].at(-1)?.[1]);
    const change = (operation: FlowchartJobOperation): Reply => ({ tool: tool("change_job"), input: { rev, operation } });
    const readJob: Reply = { tool: tool("read_job"), input: {} };
    const jobIn = (result: string) => (JSON.parse(/at rev \d+:\n([\s\S]*?)\n(?:What is missing|Nothing is missing)/.exec(result)![1]!) as { job: FlowchartJob }).job;
    const listed = results.find((r) => r.startsWith("Tools connected on that computer:") || r.startsWith("That computer has no tools"));
    const tools = listed?.startsWith("Tools") ? (JSON.parse(listed.slice(listed.indexOf("\n") + 1)) as ConnectedTool[]) : [];

    // The first turn: start from the template, see the tools, read the job it started, and fill all it can at once; then ask the rest.
    if (k === 0) {
      const opening: Reply[] = [readJob, { tool: tool("start_from_job_template"), input: { rev, template: TEMPLATE.template } }, { tool: tool("list_tools"), input: {} }, readJob];
      if (since.length < opening.length) return opening[since.length]!;
      const turn = [...operationsFor(BUILT_AT_ONCE, jobIn(since[3]!), tools).map(change), { text: ASKED }];
      return turn[since.length - opening.length] ?? turn.at(-1)!;
    }
    // Their answer: filled in at once.
    if (since.length === 0) return readJob;
    const turn = [...operationsFor(ONLY_THEY_KNOW, jobIn(since[0]!), tools).map(change), { text: COMPLETE }];
    return turn[since.length - 1] ?? turn.at(-1)!;
  };
}

/** The operations that fill `stages` of `start`, one stage after another. */
function operationsFor(stages: string[], start: FlowchartJob, tools: readonly ConnectedTool[]): FlowchartJobOperation[] {
  let job = start;
  const operations: FlowchartJobOperation[] = [];
  for (const name of stages) {
    for (const operation of stageOperations(STAGES.findIndex((x) => x.stage === name), job, tools)) {
      const applied = applyFlowchartJobOperation(job, operation);
      if (!applied.ok) throw new Error(`the stand-in agent's ${operation.op} can't be applied: ${applied.says}`);
      job = applied.job;
      operations.push(operation);
    }
  }
  return operations;
}

/** The operations that fill stage `s` of `job` with what the person agreed, worked out on a copy so each is made on the job the one before it left. */
function stageOperations(s: number, start: FlowchartJob, tools: readonly ConnectedTool[]): FlowchartJobOperation[] {
  let job = start;
  const operations: FlowchartJobOperation[] = [];
  const apply = (operation: FlowchartJobOperation) => {
    const applied = applyFlowchartJobOperation(job, operation);
    if (!applied.ok) throw new Error(`the stand-in agent's ${operation.op} can't be applied: ${applied.says}`);
    job = applied.job;
    operations.push(operation);
  };
  const stepOf = (id: string) => job.steps.find((x) => x.id === id)!;
  switch (STAGES[s]!.stage) {
    case "Your tools": {
      let yourself = 0;
      for (const { id } of start.steps.filter((x) => x.kind === "tool")) {
        const step = stepOf(id);
        if (step.kind !== "tool") continue;
        const picked = tools.find((t) => lastPart(t.name) === DOES[step.needs!]);
        if (picked) {
          apply({ op: "change-step", step: { ...step, tool: picked.name } });
          continue;
        }
        // I'll do this part myself: a review step in its place that shows what its inputs come from.
        const review = YOURSELF[yourself++]!;
        const next = step.waysOut.find((w) => w.id === "next")!.to;
        const into = job.steps.flatMap((x) => x.waysOut.filter((w) => w.to === id).map((w) => ({ step: x.id, wayOut: w.id })));
        const shows = step.inputs.flatMap((input) => (input.from && "variable" in input.from ? [input.from.variable] : []));
        const waysOut = [
          { id: "did-it", label: "Done", to: next },
          { id: "skip", label: "Skip", to: next },
          { id: "no-answer", label: "no answer in time", to: next },
        ];
        apply({ op: "add-step", step: { id: review, kind: "review", title: `Do this yourself: ${step.needs}`, section: step.section, as: "question", shows, canChange: [], correctionOn: [], waysOut }, from: into[0] });
        for (const w of into.slice(1)) apply({ op: "join-way-out", ...w, to: review });
        apply({ op: "remove-step", step: id });
      }
      // The AI steps that read their mail or CRM, as the tools stage's "how to help" says (isoplan-app's outreach.json): the tool picked of each kind in place of the one named, or none when none was picked.
      for (const step of job.steps) {
        if (step.kind !== "ai") continue;
        const uses = step.tools.flatMap((t) => (!t.startsWith("mcp__") ? [t] : tools.filter((x) => lastPart(x.name) === lastPart(t)).map((x) => x.name).slice(0, 1)));
        if (uses.join() !== step.tools.join()) apply({ op: "change-step", step: { ...step, tools: uses } });
      }
      break;
    }
    case "How much and when": {
      apply({ op: "change-job-settings", settings: { schedule: { ...job.schedule, at: "07:00" } } });
      const numbers: Record<string, number> = { "checked-at-most-100": 100, "emails-ready-under-20": 20, "four-working-days-gone": 4, "ten-working-days-since-the-follow-up": 10 };
      for (const [id, n] of Object.entries(numbers)) {
        const step = stepOf(id);
        if (step.kind === "if-else") apply({ op: "change-step", step: { ...step, with: { fixed: n } } });
      }
      break;
    }
    default:
      for (const { step: id } of STAGES[s]!.fills) {
        const step = stepOf(id!);
        if (step.kind === "ai") apply({ op: "change-step", step: { ...step, brief: BRIEFS[id!]! } });
      }
  }
  return operations;
}

/** A stand-in office for one person's employee: their unsaved changes, the job templates, and the tools their computer last said are connected. */
function jobTemplateOffice(toolsHere: () => ConnectedTool[]) {
  const office = { rev: 0, job: newFlowchartJob("Outreach"), asks: [] as EmployeeBuilderRequestMessage[] };
  const answered = (m: EmployeeBuilderRequestMessage, answer: EmployeeBuilderAnswer): EmployeeBuilderAnswerMessage => EmployeeBuilderAnswerMessageSchema.parse({ type: "employee-builder-answer", v: PROTOCOL_VERSION, id: m.id, answer });
  const refused = (m: EmployeeBuilderRequestMessage, refusal: EmployeeBuilderRefusal): EmployeeBuilderAnswerMessage => EmployeeBuilderAnswerMessageSchema.parse({ type: "employee-builder-answer", v: PROTOCOL_VERSION, id: m.id, refused: refusal });
  const problems = () => checkFlowchartJob(office.job, toolsHere());
  function answer(m: EmployeeBuilderRequestMessage): EmployeeBuilderAnswerMessage {
    office.asks.push(m);
    const ask = m.ask;
    switch (ask.tool) {
      case "list-employees":
        return answered(m, { tool: "list-employees", employees: [{ employee: EMPLOYEE, key: KEY, name: "Outreach", office: OFFICE, on: false }], offices: [OFFICE] });
      case "list-job-templates":
        return answered(m, { tool: "list-job-templates", templates: [TEMPLATE] });
      case "start-from-job-template":
        if (ask.rev !== office.rev) return refused(m, { reason: "stale", says: "Your unsaved changes have changed since you read them.", rev: office.rev });
        if (ask.template !== TEMPLATE.template) return refused(m, { reason: "cannot", says: "This office has no such job template." });
        office.job = { ...jobTemplateStart(), name: office.job.name };
        office.rev += 1;
        return answered(m, { tool: "start-from-job-template", rev: office.rev, stages: STAGES, problems: problems() });
      case "read-job":
        return answered(m, { tool: "read-job", rev: office.rev, job: office.job, on: false, problems: problems() });
      case "change-job": {
        if (ask.rev !== office.rev) return refused(m, { reason: "stale", says: "Your unsaved changes have changed since you read them.", rev: office.rev });
        const applied = applyFlowchartJobOperation(office.job, ask.operation);
        if (!applied.ok) return refused(m, { reason: "cannot", says: applied.says });
        office.job = applied.job;
        office.rev += 1;
        return answered(m, { tool: "change-job", rev: office.rev, changed: applied.changed, problems: problems() });
      }
      case "list-tools":
        return answered(m, { tool: "list-tools", tools: toolsHere() });
      default:
        return refused(m, { reason: "cannot", says: "Not in this office." });
    }
  }
  return { office, answer };
}

/** From the first screen's job template to the job the conversation ends in, then the office's Try on it; what each part left. */
async function startFromTheJobTemplate(connected: boolean) {
  let toolsHere = (): ConnectedTool[] => [];
  const { office, answer } = jobTemplateOffice(() => toolsHere());
  const r = await rig({ connected, agent: builderAgent() });
  toolsHere = () => r.of("connected-tools").at(-1)?.tools ?? [];
  // The template it used last, from runs before: with none kept, a trial run writes no email.
  r.storage.values.set("last-template", "C");
  const runner = await r.runner({ builder: answer });
  const turnsEnded = () => runner.driven.filter((m: DrivenMessage) => m.kind === "turn-ended").length;

  // The first screen: the job template picked starts the builder's session with its instruction.
  runner.c.take({ type: "employee-builder-session-start", v: PROTOCOL_VERSION, id: START, employee: EMPLOYEE, by: SAM, instruction: START_FROM });
  await until(() => r.of("employee-builder-session-started").some((m) => m.id === START), 60000, "the session started");
  const session = (r.of("employee-builder-session-started").find((m) => m.id === START) as { session: string }).session;
  await until(() => turnsEnded() === 1, 240000, "the job built and the rest asked");
  const afterFirstTurn = structuredClone(office.job);
  // The person's one answer.
  runner.driver!.take(SERVER, { type: "drive", v: PROTOCOL_VERSION, by: SAM, id: randomUUID(), kind: "instruct", session, text: ANSWER });
  await until(() => turnsEnded() === 2, 240000, "the answer filled in");
  return { ...r, runner, office, session, toolsHere, turnsEnded, afterFirstTurn };
}

/** The office's Try on `job`: a trial run through each list's first, with what each AI and tool step does on that computer. */
function tryIt(r: Awaited<ReturnType<typeof startFromTheJobTemplate>>, job: FlowchartJob) {
  const stepsInTrialRun = Object.fromEntries(job.steps.flatMap((x) => (x.kind === "ai" || x.kind === "tool" ? [[x.id, whatAStepDoesInATrialRun(x, r.toolsHere())] as const] : [])));
  r.runner.c.take({ type: "employee-trial-run", v: PROTOCOL_VERSION, id: TRIAL, employee: EMPLOYEE, key: KEY, by: SAM, job, stepsInTrialRun, firstOfEachList: 1 });
  const lines = () => [...new Map(r.of("employee-run-record").filter((m) => m.run === TRIAL).map((m) => [m.n, m])).values()].sort((a, b) => a.n - b.n).flatMap((m) => m.steps);
  const ended = () => r.of("employee-run-record").find((m) => m.run === TRIAL && m.ended)?.ended;
  return { lines, ended, waiting: (step: string) => r.of("employee-review-waiting").filter((m) => m.run === TRIAL && m.step === step) };
}

/** What the conversation always leaves: the job built in the first turn but for what only the person knows, then that filled in, by Isoplan's builder expert alone; nothing saved. */
function expectBuiltAtOnce(r: Awaited<ReturnType<typeof startFromTheJobTemplate>>) {
  const { office, session, afterFirstTurn } = r;
  expect(office.asks.find((m) => m.ask.tool === "start-from-job-template")?.ask).toEqual({ tool: "start-from-job-template", rev: 0, template: TEMPLATE.template });
  // The session's start asks which employee it is; every other ask is its agent's.
  for (const m of office.asks.filter((x) => x.ask.tool !== "list-employees")) expect(m).toMatchObject({ session, employee: EMPLOYEE });
  expect(office.asks.some((m) => m.ask.tool === "save")).toBe(false);
  // Two turns: the build, and the person's one answer.
  expect(r.runner.driven.flatMap((m) => (m.kind === "turn-ended" ? [m.outcome] : []))).toEqual(["done", "done"]);
  // After the first turn every field it could fill is filled; only where to look and who qualifies wait for the person.
  const briefOf = (job: FlowchartJob, id: string) => (job.steps.find((x) => x.id === id) as { brief?: string }).brief;
  for (const id of ["write-the-email", "write-the-follow-up"]) expect(briefOf(afterFirstTurn, id)).toBe(BRIEFS[id]);
  for (const id of ["find-agencies", "does-it-qualify"]) expect(briefOf(afterFirstTurn, id) ?? "").toBe("");
  expect(afterFirstTurn.schedule).toMatchObject({ every: "weekday", at: "07:00" });
  // Then every field is filled, and the job keeps the name the person gave it.
  const job = office.job;
  for (const [id, brief] of Object.entries(BRIEFS)) expect(briefOf(job, id)).toBe(brief);
  expect(job.name).toBe("Outreach");
  // Isoplan's builder expert: offered the builder's tools alone (beside Claude Code's own placeholder, which does nothing), and never say_stage.
  const offered = new Set(r.api.bodies.filter((b) => systemOf(b).includes("Isoplan's employee builder")).flatMap((b) => (b.tools ?? []).map((t) => t.name)));
  expect([...offered].filter((name) => !name.startsWith(tool("")) && name !== "DeferredToolPlaceholder")).toEqual([]);
  expect(offered.has(tool("say_stage"))).toBe(false);
}

test("from the first screen's outreach job template, with a mail tool and a CRM connected, real Claude Code builds the whole job at once, asks only where to look and who qualifies, and with that answer ends in a complete outreach flowchart, with no step added or removed; a trial run of it goes through and sends nothing", async () => {
  const r = await startFromTheJobTemplate(true);
  expectBuiltAtOnce(r);
  const job = r.office.job;

  // Complete: the check finds nothing missing with the tools on that computer, and the steps are the template's own.
  expect(checkFlowchartJob(job, r.toolsHere())).toEqual([]);
  expect(job.steps.map((x) => x.id)).toEqual(outreachFlowchartJob().steps.map((x) => x.id));
  // Each tool step uses the connected tool that does what it needs.
  expect(Object.fromEntries(job.steps.flatMap((x) => (x.kind === "tool" ? [[x.id, x.tool]] : [])))).toEqual({
    "send-it-from-gmail": "mcp__gmail__send_message",
    "record-it-in-attio": "mcp__attio__upsert-record",
    "mark-it-lost": "mcp__attio__update-record",
    "mark-it-replied": "mcp__attio__update-record",
    "put-it-on-hold": "mcp__attio__update-record",
    "send-the-follow-up": "mcp__gmail__reply",
    "record-the-follow-up": "mcp__attio__create-note",
    "mark-it-no-reply": "mcp__attio__update-record",
  });

  // Tried: its email waits at the review, and approved, the path ends having sent nothing.
  const trial = tryIt(r, job);
  await until(() => trial.waiting("review-the-email").length === 1, 240000, "the email waits");
  await r.answer(r.runner, trial.waiting("review-the-email")[0]!, "approve");
  await until(() => trial.lines().some((l) => l.step === "approved-as-written"), 240000, "the approved email's path ended");
  await until(() => trial.ended() !== undefined, 60000, "the trial run ended");
  expect(trial.ended()!.how).toBe("ran");
  expect(trial.lines().filter((l) => l.onlyShown).map((l) => l.step)).toEqual(expect.arrayContaining(["send-it-from-gmail", "record-it-in-attio"]));
  expect(r.gmail.calls).toEqual([]);
  expect(r.attio.calls).toEqual([]);
});

test("from the outreach job template with neither a mail tool nor a CRM connected, the job is still built at once and ends complete: each tool step is a review step that shows what to copy, and a trial run of it goes through, waiting at each", async () => {
  const r = await startFromTheJobTemplate(false);
  expectBuiltAtOnce(r);
  const job = r.office.job;
  const template = outreachFlowchartJob();
  const toolSteps = template.steps.filter((x) => x.kind === "tool");

  // Complete with nothing connected; no tool step is left, and in each one's place is a review step that shows what its inputs came from.
  expect(r.toolsHere().filter((t) => t.name.startsWith("mcp__"))).toEqual([]);
  expect(checkFlowchartJob(job, r.toolsHere())).toEqual([]);
  expect(job.steps.some((x) => x.kind === "tool")).toBe(false);
  expect(job.steps.map((x) => x.id).sort()).toEqual([...template.steps.filter((x) => x.kind !== "tool").map((x) => x.id), ...YOURSELF].sort());
  const inItsPlace = (id: string | null) => (toolSteps.some((x) => x.id === id) ? YOURSELF[toolSteps.findIndex((x) => x.id === id)]! : id);
  for (const [i, replaced] of toolSteps.entries()) {
    if (replaced.kind !== "tool") continue;
    const review = job.steps.find((x) => x.id === YOURSELF[i])!;
    const next = inItsPlace(replaced.waysOut.find((w) => w.id === "next")!.to);
    expect(review).toMatchObject({ kind: "review", as: "question", shows: replaced.inputs.flatMap((x) => (x.from && "variable" in x.from ? [x.from.variable] : [])) });
    expect(review.waysOut.map((w) => [w.id, w.to])).toEqual([["did-it", next], ["skip", next], ["no-answer", next]]);
    // Every arrow that led into the tool step leads into it.
    for (const into of template.steps.filter((x) => x.kind !== "tool")) {
      for (const w of into.waysOut.filter((x) => x.to === replaced.id)) expect(job.steps.find((x) => x.id === into.id)!.waysOut.find((x) => x.id === w.id)!.to).toBe(review.id);
    }
  }

  // Tried: approved, the email waits to be sent by hand, showing what to copy; then the CRM line does; done, the path ends.
  const trial = tryIt(r, job);
  await until(() => trial.waiting("review-the-email").length === 1, 240000, "the email waits");
  await r.answer(r.runner, trial.waiting("review-the-email")[0]!, "approve");
  const [sendIt, recordIt] = [YOURSELF[0]!, YOURSELF[1]!];
  await until(() => trial.waiting(sendIt).length === 1, 240000, "sending it yourself waits");
  expect(trial.waiting(sendIt)[0]!.shows.map((x) => [x.variable, x.value])).toEqual([
    ["address", "hello@harbour-pine.example"],
    ["subject", "A question about your site"],
    ["email", "Dear Ana Pine, we build websites."],
  ]);
  await r.answer(r.runner, trial.waiting(sendIt)[0]!, "did-it");
  await until(() => trial.waiting(recordIt).length === 1, 240000, "recording it yourself waits");
  expect(trial.waiting(recordIt)[0]!.shows.map((x) => [x.variable, x.value])).toEqual([["this-agency", "harbour-pine.example"]]);
  await r.answer(r.runner, trial.waiting(recordIt)[0]!, "did-it");
  await until(() => trial.lines().some((l) => l.step === "approved-as-written"), 240000, "the email's path ended");
  await until(() => trial.ended() !== undefined, 60000, "the trial run ended");
  expect(trial.ended()!.how).toBe("ran");
  expect(r.gmail.calls).toEqual([]);
  expect(r.attio.calls).toEqual([]);
});
