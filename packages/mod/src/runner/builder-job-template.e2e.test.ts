// Starting from the outreach job template end to end with real Claude Code (isoplan-app#457), in the
// rig builder-employee-outreach-fixture.ts sets up. The stand-in Messages API plays the employee
// builder's agent as its prompt says: it starts from the job template on the instruction the first
// screen sends, settles the five stages one at a time, says what goes in and changes the job only once
// the person agrees, and says the stages after each. The stand-in office answers its asks with the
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
  type EmployeeBuilderAsk,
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

/** What the person types, stage by stage: their answer, what the agent proposes, what it fills on their yes, and what say_stage says once it is settled. */
const AGREED = "Yes, that's right: put it in.";
const TALK = [
  {
    question: "Where are the companies you want to write to, and what kind of company are they?",
    answer: "Web agencies in Leeds, then Sheffield, then York.",
    proposal: "I'll write the search as: one place a run, Leeds, Sheffield, then York, looking for web agencies not already in your CRM. Shall I put that in?",
    settled: "Web agencies in Leeds, Sheffield, then York, one place a run.",
  },
  {
    question: "Which of those agencies are worth writing to?",
    answer: "Still trading, not part of a large firm, and more than one person.",
    proposal: "An agency qualifies when it is still trading, isn't part of a large firm, and is more than one person. Shall I put that in?",
    settled: "Still trading, independent, more than one person.",
  },
  {
    question: "How do your emails read? Tell me about one that worked.",
    answer: "Short and friendly. Open with what caught my eye, ask for a quick call, sign off with my first name.",
    proposal: "Your first email opens with what caught your eye, asks for a quick call and signs off with your first name; the follow-up is two lines in the same thread. Shall I put that in?",
    settled: "Short and friendly, opening with what caught your eye.",
  },
  {
    question: "Which of your tools should send the emails and keep your CRM up to date?",
    answer: { connected: "Use my Gmail and my CRM.", nothing: "I have neither connected: I'll do this part myself." },
    proposal: { connected: "Gmail sends the email and the follow-up, and your CRM keeps each company's stage and its notes. Shall I put that in?", nothing: "Then each email waits for you to send it yourself, and each CRM change waits for you to make it, with everything to copy shown. Shall I put that in?" },
    settled: { connected: "Gmail sends, the CRM keeps each company's stage.", nothing: "You send each email and update your CRM yourself." },
  },
  {
    question: "When should it run, and how much should it do each time?",
    answer: "Every weekday at 07:00, and keep your numbers.",
    proposal: "It runs every weekday at 07:00, checks at most 100 companies and gets fewer than 20 emails ready a run, follows up after 4 working days, and counts no reply 10 working days after that. Shall I put that in?",
    settled: "Every weekday at 07:00, up to 20 emails a run.",
  },
];
const START_FROM = `Start from the job template ${TEMPLATE.name} (${TEMPLATE.template})`;
const COMPLETE = "Your job is complete: nothing is missing.";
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
 * the person's messages it answers says where the conversation is, and the builder's tool results
 * since it say how far through its turn it is.
 */
function builderAgent(said: { connected: boolean }) {
  const ofPerson = <T,>(x: T | { connected: T; nothing: T }) => (typeof x === "object" && x !== null && "connected" in x ? x[said.connected ? "connected" : "nothing"] : x) as T;
  const person = [START_FROM, ...TALK.flatMap((t) => [ofPerson(t.answer), AGREED])];

  return (b: Body): Reply | null => {
    if (!b.messages.some((m) => textOf(m).includes("Isoplan's employee builder"))) return null;
    if (!b.tools?.some((t) => t.name === tool("read_job"))) return { tool: "ToolSearch", input: { query: `select:${["read_job", "start_from_job_template", "change_job", "say_stage", "list_tools"].map(tool).join(",")}` } };
    // The person's latest message, and what the builder's tools said since it.
    let k = -1;
    let from = 0;
    b.messages.forEach((m, i) => {
      if (m.role === "user" && person.some((p) => textOf(m).includes(p))) [k, from] = [k + 1, i];
    });
    const since = builderResults(b, from);
    const results = builderResults(b);
    const rev = Number([...results.join("\n").matchAll(/\brev (\d+)\b/g)].at(-1)?.[1]);
    const change = (operation: FlowchartJobOperation): Reply => ({ tool: tool("change_job"), input: { rev, operation } });
    const sayStage = (settled: number): Reply => ({
      tool: tool("say_stage"),
      input: { stages: [...TALK.slice(0, settled).map((t, i) => ({ stage: STAGES[i]!.stage, state: "settled", says: ofPerson(t.settled) })), ...(settled < TALK.length ? [{ stage: STAGES[settled]!.stage, state: "on", says: "Talking it through." }] : [])] },
    });
    const readJob: Reply = { tool: tool("read_job"), input: {} };

    // Starting: read the job, start from the template, and ask about its first stage.
    if (k === 0) return [readJob, { tool: tool("start_from_job_template"), input: { rev, template: TEMPLATE.template } }, sayStage(0), { text: TALK[0]!.question }][since.length] ?? { text: TALK[0]!.question };
    // The person's answer to stage s: say what goes in, and wait for their yes.
    const s = Math.floor((k - 1) / 2);
    if (k % 2 === 1) return { text: ofPerson(TALK[s]!.proposal) };
    // Their yes: read the job, fill the stage's fields, say the stages, and go on to the next.
    if (since.length === 0) return readJob;
    const job = (JSON.parse(/at rev \d+:\n([\s\S]*?)\n(?:What is missing|Nothing is missing)/.exec(since[0]!)![1]!) as { job: FlowchartJob }).job;
    const listed = results.find((r) => r.startsWith("Tools connected on that computer:") || r.startsWith("That computer has no tools"));
    const tools = listed?.startsWith("Tools") ? (JSON.parse(listed.slice(listed.indexOf("\n") + 1)) as ConnectedTool[]) : [];
    const last = s === TALK.length - 1;
    const turn: Reply[] = [...stageOperations(s, job, tools).map(change), sayStage(s + 1), ...(STAGES[s + 1]?.stage === "Your tools" ? [{ tool: tool("list_tools"), input: {} }] : []), ...(last ? [readJob] : []), { text: last ? COMPLETE : TALK[s + 1]!.question }];
    return turn[since.length - 1] ?? turn.at(-1)!;
  };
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

/** A stand-in office for one person's employee: their unsaved changes, the job templates, the stages said, and the tools their computer last said are connected. */
function jobTemplateOffice(toolsHere: () => ConnectedTool[]) {
  const office = { rev: 0, job: newFlowchartJob("Outreach"), said: [] as Extract<EmployeeBuilderAsk, { tool: "say-stage" }>["stages"][], asks: [] as EmployeeBuilderRequestMessage[] };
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
      case "say-stage":
        office.said.push(ask.stages);
        return answered(m, { tool: "say-stage" });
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
  const r = await rig({ connected, agent: builderAgent({ connected }) });
  toolsHere = () => r.of("connected-tools").at(-1)?.tools ?? [];
  // The template it used last, from runs before: with none kept, a trial run writes no email.
  r.storage.values.set("last-template", "C");
  const runner = await r.runner({ builder: answer });
  const turnsEnded = () => runner.driven.filter((m: DrivenMessage) => m.kind === "turn-ended").length;

  // The first screen: the job template picked starts the builder's session with its instruction.
  runner.c.take({ type: "employee-builder-session-start", v: PROTOCOL_VERSION, id: START, employee: EMPLOYEE, by: SAM, instruction: START_FROM });
  await until(() => r.of("employee-builder-session-started").some((m) => m.id === START), 60000, "the session started");
  const session = (r.of("employee-builder-session-started").find((m) => m.id === START) as { session: string }).session;
  await until(() => turnsEnded() === 1, 240000, "the first stage asked about");
  // Each stage: the person's answer, what the agent will put in, and their yes.
  for (const [i, t] of TALK.entries()) {
    for (const [n, text] of [typeof t.answer === "string" ? t.answer : t.answer[connected ? "connected" : "nothing"], AGREED].entries()) {
      runner.driver!.take(SERVER, { type: "drive", v: PROTOCOL_VERSION, by: SAM, id: randomUUID(), kind: "instruct", session, text });
      await until(() => turnsEnded() === 2 + 2 * i + n, 240000, `stage ${i + 1}, turn ${n + 1}`);
    }
  }
  return { ...r, runner, office, session, toolsHere, turnsEnded };
}

/** The office's Try on `job`: a trial run through each list's first, with what each AI and tool step does on that computer. */
function tryIt(r: Awaited<ReturnType<typeof startFromTheJobTemplate>>, job: FlowchartJob) {
  const stepsInTrialRun = Object.fromEntries(job.steps.flatMap((x) => (x.kind === "ai" || x.kind === "tool" ? [[x.id, whatAStepDoesInATrialRun(x, r.toolsHere())] as const] : [])));
  r.runner.c.take({ type: "employee-trial-run", v: PROTOCOL_VERSION, id: TRIAL, employee: EMPLOYEE, key: KEY, by: SAM, job, stepsInTrialRun, firstOfEachList: 1 });
  const lines = () => [...new Map(r.of("employee-run-record").filter((m) => m.run === TRIAL).map((m) => [m.n, m])).values()].sort((a, b) => a.n - b.n).flatMap((m) => m.steps);
  const ended = () => r.of("employee-run-record").find((m) => m.run === TRIAL && m.ended)?.ended;
  return { lines, ended, waiting: (step: string) => r.of("employee-review-waiting").filter((m) => m.run === TRIAL && m.step === step) };
}

/** What the conversation always leaves: the stages said one at a time and in order, the asks its own session's, and nothing saved. */
function expectTheStagesSettledInOrder(r: Awaited<ReturnType<typeof startFromTheJobTemplate>>) {
  const { office, session } = r;
  expect(office.asks.find((m) => m.ask.tool === "start-from-job-template")?.ask).toEqual({ tool: "start-from-job-template", rev: 0, template: TEMPLATE.template });
  // The session's start asks which employee it is; every other ask is its agent's.
  for (const m of office.asks.filter((x) => x.ask.tool !== "list-employees")) expect(m).toMatchObject({ session, employee: EMPLOYEE });
  for (const said of office.said) {
    expect(said.filter((x) => x.state === "on").length).toBeLessThanOrEqual(1);
    expect(said.map((x) => x.stage)).toEqual(STAGES.slice(0, said.length).map((x) => x.stage));
  }
  expect(office.said.at(-1)!.map((x) => [x.stage, x.state])).toEqual(STAGES.map((x) => [x.stage, "settled"]));
  expect(office.asks.some((m) => m.ask.tool === "save")).toBe(false);
  expect(r.runner.driven.flatMap((m) => (m.kind === "turn-ended" ? [m.outcome] : []))).toEqual(Array(1 + 2 * TALK.length).fill("done"));
  // Every field a stage fills is filled as agreed, and the job keeps the name the person gave it.
  const job = office.job;
  for (const [id, brief] of Object.entries(BRIEFS)) expect(job.steps.find((x) => x.id === id)).toMatchObject({ brief });
  expect(job.schedule).toMatchObject({ every: "weekday", at: "07:00" });
  expect(job.name).toBe("Outreach");
}

test("from the first screen's outreach job template, with a mail tool and a CRM connected, a conversation with real Claude Code settles its five stages in order and ends in a complete outreach flowchart, with no step added or removed; a trial run of it goes through and sends nothing", async () => {
  const r = await startFromTheJobTemplate(true);
  expectTheStagesSettledInOrder(r);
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

test("from the outreach job template with neither a mail tool nor a CRM connected, the conversation still ends in a complete flowchart: each tool step is a review step that shows what to copy, and a trial run of it goes through, waiting at each", async () => {
  const r = await startFromTheJobTemplate(false);
  expectTheStagesSettledInOrder(r);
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
