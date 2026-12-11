// One click on an employee creation suggestion end to end with real Claude Code (isoplan-app#458), in
// the rig of builder-session.e2e.test.ts: a stand-in Messages API (ANTHROPIC_BASE_URL, a dummy key, an
// empty Claude folder, nonessential traffic off, this session's own Claude Code and Anthropic variables
// stripped), scripted to build and save as the suggestion's agent would, and a stand-in office over
// this computer's record link (expert-stack-fixture.ts) that keeps the employee's unsaved changes and
// saves with the protocol's own applyFlowchartJobOperation and checkFlowchartJob. The runner's side is
// put together as main.ts puts it: the starts by hand and the suggestions they make, the office's
// link, the builder's tools and sessions, the driver, and the runner's local MCP endpoint. Every
// process is started hidden, so none could open a window.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import {
  applyFlowchartJobOperation,
  checkFlowchartJob,
  DataLayerMessageSchema,
  EmployeeBuilderAnswerMessageSchema,
  newFlowchartJob,
  newFlowchartStep,
  PROTOCOL_VERSION,
  type DrivenMessage,
  type EmployeeBuilderAnswer,
  type EmployeeBuilderAnswerMessage,
  type EmployeeBuilderRefusal,
  type EmployeeBuilderRequestMessage,
  type FlowchartJob,
} from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import type { RunnerEmployeeBuilderMessage, RunnerEmployeeMessage } from "../data-layer/link.js";
import { createBuilderEmployeeLink } from "./builder-employee-link.js";
import { builderMcpFor, createBuilderSessions, EMPLOYEE_BUILDER_MCP_SERVER } from "./builder-session.js";
import { createBuilderTools } from "./builder-tools.js";
import { findClaude } from "./claude-binary.js";
import { employeeBuilderFolderPath } from "./employee-builder-folder.js";
import { createEmployeeCreationSuggestions } from "./employee-creation-suggestions.js";
import { until } from "./employee-fixture.js";
import { createEmployeeTools } from "./employee-tools.js";
import type { EmployeeSettings } from "./employee.js";
import { computer, directoryOf, PROJECT, SAM, SERVER } from "./expert-stack-fixture.js";
import { createJobsStartedByHand } from "./jobs-started-by-hand.js";
import { fill } from "./prompts.js";
import { createRegistry, registryPath } from "./registry.js";
import { loadPatterns } from "./scan.js";
import { createDriver, type DriveSettings } from "./session.js";
import { WHAT_THE_SUGGESTION_SAW } from "./what-the-suggestion-saw.js";
import { createCheckBeforeItLeaves } from "./what-was-learned-before-it-leaves.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 480000 });

const closing: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const EMPLOYEE = "4d3c2b1a-0f9e-4d8c-8b7a-6f5e4d3c2b1a";
const KEY = "weekly-report";
const OFFICE = { id: "team", name: "Fernwood" };
const START = "a9b8c7d6-e5f4-4a3b-9c2d-1e0f9a8b7c6d";
const WRITE = "8f1e2d3c-4b5a-4c6d-9e7f-0a1b2c3d4e5f";
const SKILL = "weekly-report";
/** What each day's session by hand was given and answered, newest first. */
const DAYS = ["4 Dec", "3 Dec", "2 Dec", "1 Dec"].map((day) => ({ session: randomUUID(), args: `for Fernwood, ${day}`, reply: `The Fernwood report for ${day} is written: three repos merged, one release.` }));

const tool = (name: string) => `mcp__${EMPLOYEE_BUILDER_MCP_SERVER}__${name}`;

type Block = { type: string; text?: string; content?: string | Block[]; id?: string; name?: string; tool_use_id?: string };
type Body = { model: string; stream?: boolean; tools?: { name: string }[]; messages: { role: string; content: string | Block[] }[] };
const textOf = (content: string | Block[] | undefined) => (typeof content === "string" ? content : (content ?? []).flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n"));
const blocksOf = (messages: Body["messages"]) => messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content));
/** What each tool call named `name` (or starting with it) said, in order. */
const resultsOf = (b: Body, name: (n: string) => boolean) => {
  const calls = new Set(blocksOf(b.messages).flatMap((c) => (c.type === "tool_use" && c.name && name(c.name) ? [c.id] : [])));
  return blocksOf(b.messages).flatMap((c) => (c.type === "tool_result" && calls.has(c.tool_use_id) ? [textOf(c.content)] : []));
};

type Reply = { text: string } | { tool: string; input: Record<string, unknown> };

/**
 * A stand-in Messages API that plays the suggestion's agent: every request kept. The agent's own (its
 * first instruction is prompts/employee-builder-from-suggestion.md) reads what the suggestion saw,
 * reads the job, looks for a job template, builds a one-step job on a daily schedule, checks it, and
 * saves it once nothing is missing.
 */
async function messagesApi() {
  const bodies: Body[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8").on("data", (piece: string) => (raw += piece));
    request.on("end", () => {
      if (!request.url?.startsWith("/v1/messages")) return void response.writeHead(404).end();
      if (request.url.startsWith("/v1/messages/count_tokens")) return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 1000 }));
      const b = JSON.parse(raw) as Body;
      bodies.push(b);
      const reply = replyTo(b);
      const usage = { input_tokens: 2000, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      const message = { id: `msg_${bodies.length}`, type: "message", role: "assistant", model: b.model, content: [], stop_reason: null, stop_sequence: null, usage };
      const block = "tool" in reply ? { type: "tool_use", id: `toolu_${bodies.length}`, name: reply.tool, input: reply.input } : { type: "text", text: reply.text };
      const stop = "tool" in reply ? "tool_use" : "end_turn";
      if (!b.stream) return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...message, content: [block], stop_reason: stop }));
      response.writeHead(200, { "content-type": "text/event-stream" });
      const event = (type: string, data: Record<string, unknown>) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      event("message_start", { message });
      if ("tool" in reply) {
        event("content_block_start", { index: 0, content_block: { type: "tool_use", id: block.id, name: reply.tool, input: {} } });
        event("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(reply.input) } });
      } else {
        event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
        event("content_block_delta", { index: 0, delta: { type: "text_delta", text: reply.text } });
      }
      event("content_block_stop", { index: 0 });
      event("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 10 } });
      event("message_stop", {});
      response.end();
    });
  });

  const agents = (b: Body) => b.messages.some((m) => textOf(m.content).includes("Its person clicked an employee creation suggestion"));

  function replyTo(b: Body): Reply {
    if (!agents(b)) return { text: "ok" };
    // The builder's tools come deferred: the agent loads them by name first.
    if (!b.tools?.some((t) => t.name === tool("read_job"))) return { tool: "ToolSearch", input: { query: `select:${["read_job", "list_job_templates", "change_job", "check_job", "save"].map(tool).join(",")}` } };
    const said = resultsOf(b, (n) => n.startsWith(tool("")));
    const rev = Number([...said.join("\n").matchAll(/\brev (\d+)\b/g)].at(-1)?.[1]);
    const change = (operation: object): Reply => ({ tool: tool("change_job"), input: { rev, operation } });
    switch (said.length) {
      case 0:
        return { tool: tool("read_job"), input: {} };
      case 1:
        return { tool: tool("list_job_templates"), input: {} };
      case 2: {
        const write = { ...newFlowchartStep("ai", WRITE), title: "Write the weekly report", brief: "Write the weekly Fernwood report from this week's merged work.", tools: [`Skill(${SKILL})`] };
        return change({ op: "add-step", step: write, from: { step: "start", wayOut: "next" } });
      }
      case 3:
        return change({ op: "change-job-settings", settings: { whatItDoes: "Writes the weekly Fernwood report.", schedule: { every: "day", at: "08:00" } } });
      case 4:
        return { tool: tool("check_job"), input: {} };
      case 5:
        return said[4]!.includes("Nothing is missing") ? { tool: tool("save"), input: {} } : { text: "Something is missing, so the job isn't saved." };
    }
    return { text: "The employee writes the weekly Fernwood report each day at 08:00. It is saved and off: turn it on when you're ready." };
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies, agents };
}

/** A stand-in office for the employee the click made: off, no save, its person's unsaved changes at rev 0. */
function standInOffice() {
  const office = { rev: 0, job: newFlowchartJob("Weekly report"), on: false, saves: [] as FlowchartJob[], latest: undefined as { save: string; by: typeof SAM; at: string } | undefined, asks: [] as EmployeeBuilderRequestMessage[] };
  const answered = (m: EmployeeBuilderRequestMessage, answer: EmployeeBuilderAnswer): EmployeeBuilderAnswerMessage => EmployeeBuilderAnswerMessageSchema.parse({ type: "employee-builder-answer", v: PROTOCOL_VERSION, id: m.id, answer });
  const refused = (m: EmployeeBuilderRequestMessage, refusal: EmployeeBuilderRefusal): EmployeeBuilderAnswerMessage => EmployeeBuilderAnswerMessageSchema.parse({ type: "employee-builder-answer", v: PROTOCOL_VERSION, id: m.id, refused: refusal });
  function answer(m: EmployeeBuilderRequestMessage): EmployeeBuilderAnswerMessage {
    office.asks.push(m);
    const ask = m.ask;
    switch (ask.tool) {
      case "list-employees":
        return answered(m, { tool: "list-employees", employees: [{ employee: EMPLOYEE, key: KEY, name: "Weekly report", office: OFFICE, on: office.on }], offices: [OFFICE] });
      case "list-job-templates":
        return answered(m, { tool: "list-job-templates", templates: [] });
      case "read-job":
        return answered(m, { tool: "read-job", rev: office.rev, job: office.job, on: office.on, ...(office.latest && { latest: office.latest }), problems: checkFlowchartJob(office.job) });
      case "change-job": {
        if (ask.rev !== office.rev) return refused(m, { reason: "stale", says: "Your unsaved changes have changed since you read them.", rev: office.rev });
        const applied = applyFlowchartJobOperation(office.job, ask.operation);
        if (!applied.ok) return refused(m, { reason: "cannot", says: applied.says });
        office.job = applied.job;
        office.rev += 1;
        return answered(m, { tool: "change-job", rev: office.rev, changed: applied.changed, problems: checkFlowchartJob(office.job) });
      }
      case "check-job":
        return answered(m, { tool: "check-job", problems: checkFlowchartJob(office.job) });
      case "save":
        office.saves.push(office.job);
        office.latest = { save: randomUUID(), by: SAM, at: new Date().toISOString() };
        return answered(m, { tool: "save", save: office.latest.save });
      default:
        return refused(m, { reason: "cannot", says: "Not in this office." });
    }
  }
  return { office, answer };
}

test("one click on an employee creation suggestion with real Claude Code: the suggestion is made from four starts by hand with no model call, and the click alone starts the agent, which is given what the suggestion saw, builds a flowchart through the builder's tools, saves it once nothing is missing, and leaves the employee off; the office is told once that it was saved", async () => {
  const binary = await findClaude(process.env, process.platform, os.homedir());
  if (!binary) throw new Error("this test runs real Claude Code, and none was found on this computer");
  const c = await computer({ account: SAM });
  closing.push(() => c.close());
  const claudeDir = c.claudeDir;
  const api = await messagesApi();
  const home = path.join(c.root, "home");
  fs.mkdirSync(home, { recursive: true });
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_)/i.test(key)));
  const env = { ...inherited, CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, CLAUDE_CODE_PLUGIN_CACHE_DIR: "", ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "isoplan-test-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
  const settings = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as EmployeeSettings & DriveSettings;
  const logs: string[] = [];
  const log = (text: string) => void logs.push(text);
  const scan = async (text: string) => (text.includes("SECRET") ? "test secret" : null);
  const { office, answer } = standInOffice();
  const sent: RunnerEmployeeBuilderMessage[] = [];
  const suggested: RunnerEmployeeMessage[] = [];
  const driven: DrivenMessage[] = [];

  // The person's skill, and the four sessions they started with it by hand, each with its transcript.
  const cwd = path.join(c.root, "fernwood");
  fs.mkdirSync(path.join(claudeDir, "skills", SKILL), { recursive: true });
  fs.mkdirSync(cwd, { recursive: true });
  const transcripts = path.join(claudeDir, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  fs.mkdirSync(transcripts, { recursive: true });
  for (const d of DAYS) {
    const lines = [
      { type: "user", message: { role: "user", content: `<command-message>${SKILL}</command-message>\n<command-name>/${SKILL}</command-name>\n<command-args>${d.args}</command-args>` } },
      { type: "user", isMeta: true, message: { role: "user", content: [{ type: "text", text: "The skill's own text." }] } },
      { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: d.reply }] } },
    ];
    fs.writeFileSync(path.join(transcripts, `${d.session}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  }

  // The runner's side, as main.ts puts it together.
  const suggestions = createEmployeeCreationSuggestions({
    file: path.join(c.isoplanDir, "runner", "employee-creation-suggestions.json"),
    settings: async () => settings.employees,
    officeFor: async () => ({ server: SERVER, project: PROJECT }),
    send: (_server, m) => (suggested.push(m), true),
    anEmployeeHereDoesIt: () => false,
    hooked: () => null,
    log,
  });
  await suggestions.load();
  const startsByHand = createJobsStartedByHand({
    file: path.join(c.isoplanDir, "runner", "jobs-started-by-hand.json"),
    claudeDir,
    settings: async () => settings.employees,
    helperPrompts: async () => [],
    onRhythm: (startedWith, rhythm, starts) => void suggestions.rhythm(startedWith, rhythm, starts),
    log,
  });
  await startsByHand.load();
  const tools = createEmployeeTools({ log });
  await tools.start();
  closing.push(() => tools.stop());
  const builderTools = createBuilderTools({
    send: (_server, m) => link.sendNow(m),
    scan,
    check: createCheckBeforeItLeaves({ secretPatterns: async () => [{ name: "test secret", regex: /SECRET/ }], personalDataPatterns: () => loadPatterns(path.join(modDir, "personal-data-patterns.json"), path.join(c.root, "none.json"), log) }),
    waitSeconds: async () => settings.employees.builderToolWaitSeconds,
    log,
  });
  const registry = createRegistry({ file: registryPath(claudeDir), log });
  await registry.restore();
  const driver = createDriver({
    claudeDir,
    account: SAM,
    offices: [{ server: SERVER, send: (m) => (driven.push(m), true), folder: async () => null, repoFolders: async () => [], home: async () => null, branchFolder: async () => ({ error: "none" }) }],
    registry,
    binary: async () => binary,
    settings: async () => settings,
    scan,
    log,
    projectOf: async () => null,
    builderSystemPrompt: path.join(modDir, "prompts", "employee-builder-system.md"),
    builderMcp: ({ server, employee, session }) => builderMcpFor(path.join(claudeDir, "isoplan", "employee-builder", "mcp"), tools, employee, (name, input) => builderTools.call({ server, session, employee }, name, input)),
    env,
  });
  closing.push(() => driver.close());
  const builderSessions = createBuilderSessions({
    claudeDir,
    file: path.join(claudeDir, "isoplan", "runner", "employee-creation-suggestion-builds.json"),
    machine: "sam-laptop",
    account: SAM,
    ask: builderTools.ask,
    driver,
    model: async () => settings.employees.builderModel,
    prompt: async (values) => fill(fs.readFileSync(path.join(modDir, "prompts", "employee-builder-session.md"), "utf8"), values).trim(),
    suggestion: (id) => suggestions.get(id),
    promptFromSuggestion: async (values) => fill(fs.readFileSync(path.join(modDir, "prompts", "employee-builder-from-suggestion.md"), "utf8"), values).trim(),
    send: (_server, m) => link.sendNow(m),
    log,
  });
  const link = createBuilderEmployeeLink({
    server: SERVER,
    recordLink: c.links.get(SERVER)!,
    employees: { apply: async () => null, listed: async () => {} },
    defaults: async () => ({ runMinutes: 1, dayMinutes: 1, runTokens: 1, dayTokens: 1, stepTries: 1, reviewWaitsForHours: 1 }),
    connectedTools: { refresh: async () => [], current: () => [], onChange: () => {} },
    builderTools,
    builderSessions,
    send: (m) => {
      sent.push(m);
      if (m.type === "employee-builder-request") setImmediate(() => c.take(answer(m)));
      return true;
    },
    log,
    checkMs: 3600000,
  });
  closing.push(() => link.stop());
  link.onOpen();
  c.take({ ...directoryOf([]), employees: true, employeeBuilder: true });
  driver.linked(SERVER);
  driver.take(SERVER, { type: "drive-policy", v: PROTOCOL_VERSION, bypassAllowed: [] });

  // Four days of the last seven, the person started the same skill by hand: the office is told of a suggestion.
  const now = Date.now();
  for (const [i, d] of [...DAYS].reverse().entries()) {
    await startsByHand.seen({ server: SERVER, bare: d.session, cwd, project: PROJECT, at: now - (DAYS.length - 1 - i) * 24 * 3600000, messages: [{ command: SKILL }] });
  }
  await until(() => suggested.some((m) => m.type === "employee-creation-suggestion"), 30000, "the suggestion was sent");
  const suggestion = suggested.find((m) => m.type === "employee-creation-suggestion")!;
  // It says what it saw, and nothing was built for it: no job, and the stand-in API was asked nothing.
  expect(Object.keys(suggestion).sort()).toEqual(["at", "id", "rhythm", "skill", "type", "v"]);
  expect(suggestion).toMatchObject({ rhythm: { kind: "days", days: 4 }, skill: SKILL });
  await suggestions.written();
  expect(api.bodies).toEqual([]);

  // The click: the office made the employee off with no save, and starts its agent on this computer.
  c.take({ type: "employee-builder-session-start", v: PROTOCOL_VERSION, id: START, employee: EMPLOYEE, by: SAM, employeeCreationSuggestion: (suggestion as { id: string }).id });
  await until(() => sent.some((m) => m.type === "employee-builder-session-started"), 60000, "the session started");
  const started = sent.find((m) => m.type === "employee-builder-session-started")!;
  expect(started).toMatchObject({ id: START, employee: EMPLOYEE });
  expect((started as { session?: string }).session).toMatch(/^claude-code:/);
  await until(() => sent.some((m) => m.type === "employee-creation-suggestion-build-ended"), 240000, "the build ended");

  // What the suggestion saw was in the session's own folder, newest first, and its agent was given it in its first instruction: it has no tool that reads files.
  const saw = fs.readFileSync(path.join(employeeBuilderFolderPath(claudeDir, EMPLOYEE), WHAT_THE_SUGGESTION_SAW), "utf8");
  const at = DAYS.map((d) => saw.indexOf(`/${SKILL} ${d.args}`));
  expect(at.every((n) => n >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  for (const d of DAYS) expect(saw).toContain(d.reply);
  const agentRequests = api.bodies.filter(api.agents);
  expect(textOf(agentRequests[0]!.messages[0]!.content)).toContain(saw.trim());
  expect([...new Set(agentRequests.flatMap((b) => (b.tools ?? []).map((t) => t.name)))].filter((name) => !name.startsWith(tool("")) && name !== "DeferredToolPlaceholder")).toEqual([]);
  expect(driven.some((m) => m.kind === "prompt")).toBe(false);

  // It built the job through the builder's tools, as that session, saved it once nothing was missing, and never turned it on.
  expect(office.asks.filter((m) => m.session !== undefined).map((m) => m.ask.tool)).toEqual(["read-job", "list-job-templates", "change-job", "change-job", "check-job", "save"]);
  expect(office.saves).toEqual([office.job]);
  expect(office.job.steps.map((s) => s.id)).toEqual(["start", WRITE]);
  expect(office.job.schedule).toMatchObject({ every: "day", at: "08:00" });
  expect(checkFlowchartJob(office.job)).toEqual([]);
  expect(office.on).toBe(false);
  expect(agentRequests.every((b) => /sonnet/i.test(b.model))).toBe(true);

  // The office was told once how the build ended, and everything the runner sent fits the protocol.
  expect(sent.filter((m) => m.type === "employee-creation-suggestion-build-ended")).toEqual([{ type: "employee-creation-suggestion-build-ended", v: PROTOCOL_VERSION, id: START, employee: EMPLOYEE, how: "saved" }]);
  expect(driven.flatMap((m) => (m.kind === "turn-ended" ? [m.outcome] : []))).toEqual(["done"]);
  for (const m of [...sent, ...suggested]) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});
