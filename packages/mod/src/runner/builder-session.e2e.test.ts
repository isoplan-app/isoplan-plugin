// An employee builder's session end to end with real Claude Code (isoplan-app#456), in the rig the
// builder-made employees run in (builder-employee-run.e2e.test.ts): a stand-in Messages API
// (ANTHROPIC_BASE_URL, a dummy key, an empty Claude folder, nonessential traffic off, this session's
// own Claude Code and Anthropic variables stripped), scripted to call the builder's tools as an agent
// would, and a stand-in office over this computer's record link (expert-stack-fixture.ts), which
// answers each ask from its person's unsaved changes with the protocol's own
// applyFlowchartJobOperation and checkFlowchartJob, and marks the steps an ask from a session changed
// until they are saved. The runner's side is put together as main.ts puts it: the office's link, the
// builder's tools and sessions, the driver, and the runner's local MCP endpoint the session's
// --mcp-config names. Every process is started hidden, so none could open a window.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { applyFlowchartJobOperation, checkFlowchartJob, DataLayerMessageSchema, EmployeeBuilderAnswerMessageSchema, newFlowchartJob, newFlowchartStep, PROTOCOL_VERSION, type DrivenMessage, type EmployeeBuilderAnswer, type EmployeeBuilderAnswerMessage, type EmployeeBuilderRefusal, type EmployeeBuilderRequestMessage, type FlowchartJob, type FlowchartStepKind } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { createBuilderEmployeeLink } from "./builder-employee-link.js";
import { builderMcpFor, createBuilderSessions, EMPLOYEE_BUILDER_MCP_SERVER } from "./builder-session.js";
import { createBuilderTools } from "./builder-tools.js";
import { findClaude } from "./claude-binary.js";
import { until } from "./employee-fixture.js";
import { createEmployeeTools } from "./employee-tools.js";
import type { EmployeeSettings } from "./employee.js";
import { computer, directoryOf, SAM, SERVER } from "./expert-stack-fixture.js";
import { fill } from "./prompts.js";
import { createRegistry, registryPath } from "./registry.js";
import { loadPatterns } from "./scan.js";
import { createDriver, type DriveSettings } from "./session.js";
import { createCheckBeforeItLeaves } from "./what-was-learned-before-it-leaves.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 480000 });

const closing: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const EMPLOYEE = "2b7e4c1a-9d3f-4e6b-8a5c-1f2e3d4c5b6a";
const KEY = "fernwood-leads";
const OFFICE = { id: "team", name: "Fernwood" };
const START = "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f";
const FIND = "0e1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a4b";
const WRITE = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
const LOG = "7d8e9f0a-1b2c-4d3e-9f4a-5b6c7d8e9f0a";
/** What the person typed under "Describe it". */
const DESCRIBE = "Write a short first email to each new lead every morning.";
const SAVE_IT = "Save it.";
/** "Also do X", once the job is open. */
const ALSO = "Also log each email in the CRM.";
/** What its person's own CLAUDE.md says. */
const PERSONAL_CLAUDE_MD = "Always ask questions through AskUserQuestion.";

const tool = (name: string) => `mcp__${EMPLOYEE_BUILDER_MCP_SERVER}__${name}`;

type Block = { type: string; text?: string; content?: string | Block[]; id?: string; name?: string; tool_use_id?: string };
type Body = { model: string; stream?: boolean; system?: string | Block[]; tools?: { name: string }[]; messages: { role: string; content: string | Block[] }[] };
const textOf = (content: string | Block[] | undefined) => (typeof content === "string" ? content : (content ?? []).flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n"));
const blocksOf = (messages: Body["messages"]) => messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content));
/** What the builder's tools said in `messages`, in order. */
const resultsIn = (messages: Body["messages"], all: Body["messages"]) => {
  const builders = new Set(blocksOf(all).flatMap((c) => (c.type === "tool_use" && c.name?.startsWith(tool("")) ? [c.id] : [])));
  return blocksOf(messages).flatMap((c) => (c.type === "tool_result" && builders.has(c.tool_use_id) ? [textOf(c.content)] : []));
};

type Reply = { text: string } | { tool: string; input: Record<string, unknown> };

/** A step of `kind` as the agent writes one, with a fresh id. */
const step = (kind: FlowchartStepKind, id: string, fields: object) => ({ ...newFlowchartStep(kind, id), ...fields });

/**
 * A stand-in Messages API that plays the builder's agent: every request kept; the agent's own (the
 * ones offered the builder's tools) answered by the person's latest instruction and the tool results
 * since it, reading the rev and the job from those results as an agent would.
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

  // The agent's own requests: its system prompt is the builder's.
  const agents = (b: Body) => textOf(b.system).includes("Isoplan's employee builder");

  function replyTo(b: Body): Reply {
    if (!agents(b)) return { text: "ok" };
    // The builder's tools come deferred: the agent loads them by name first.
    if (!b.tools?.some((t) => t.name === tool("read_job"))) return { tool: "ToolSearch", input: { query: `select:${["read_job", "change_job", "save"].map(tool).join(",")}` } };
    // The person's latest instruction, and what the tools said since it.
    let said = -1;
    let from = 0;
    b.messages.forEach((m, i) => {
      if (m.role !== "user") return;
      const k = [DESCRIBE, SAVE_IT, ALSO].findIndex((x) => textOf(m.content).includes(x));
      if (k >= 0) [said, from] = [k, i];
    });
    const since = resultsIn(b.messages.slice(from), b.messages);
    const rev = Number([...resultsIn(b.messages, b.messages).join("\n").matchAll(/\brev (\d+)\b/g)].at(-1)?.[1]);
    const change = (operation: object): Reply => ({ tool: tool("change_job"), input: { rev, operation } });
    switch ([DESCRIBE, SAVE_IT, ALSO][said]) {
      case DESCRIBE: {
        if (since.length === 0) return { tool: tool("read_job"), input: {} };
        if (since.length === 1) {
          const job = JSON.parse(/at rev \d+:\n([\s\S]*?)\n(?:What is missing|Nothing is missing)/.exec(since[0]!)![1]!) as { job: FlowchartJob };
          const start = job.job.steps.find((s) => s.kind === "start")!.id;
          return change({ op: "add-step", step: step("ai", FIND, { title: "Find new leads", brief: "List the leads that came in since yesterday." }), from: { step: start, wayOut: "next" } });
        }
        if (since.length === 2) return change({ op: "add-step", step: step("ai", WRITE, { title: "Write the email", brief: "Write a short first email to the lead." }), from: { step: FIND, wayOut: "next" } });
        return { text: "I built the job: it finds new leads, then writes each one a short first email. Nothing is saved: tell me when to save it." };
      }
      case SAVE_IT:
        return since.length === 0 ? { tool: tool("save"), input: {} } : { text: "Saved." };
      case ALSO:
        return since.length === 0 ? change({ op: "add-step", step: step("tool", LOG, { title: "Log the email" }), from: { step: WRITE, wayOut: "next" } }) : { text: "Each email is logged after it is written. Connect your CRM's tool for that step." };
    }
    return { text: "What should the employee do?" };
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies, agents };
}

/** A stand-in office for one person's employee: their unsaved changes, the saves, and the steps an ask from a session changed, until a save. */
function standInOffice() {
  const office = { rev: 0, job: newFlowchartJob("Fernwood leads"), saves: [] as FlowchartJob[], marks: new Set<string>(), asks: [] as EmployeeBuilderRequestMessage[] };
  const answered = (m: EmployeeBuilderRequestMessage, answer: EmployeeBuilderAnswer): EmployeeBuilderAnswerMessage => EmployeeBuilderAnswerMessageSchema.parse({ type: "employee-builder-answer", v: PROTOCOL_VERSION, id: m.id, answer });
  const refused = (m: EmployeeBuilderRequestMessage, refusal: EmployeeBuilderRefusal): EmployeeBuilderAnswerMessage => EmployeeBuilderAnswerMessageSchema.parse({ type: "employee-builder-answer", v: PROTOCOL_VERSION, id: m.id, refused: refusal });
  function answer(m: EmployeeBuilderRequestMessage): EmployeeBuilderAnswerMessage {
    office.asks.push(m);
    const ask = m.ask;
    switch (ask.tool) {
      case "list-employees":
        return answered(m, { tool: "list-employees", employees: [{ employee: EMPLOYEE, key: KEY, name: "Fernwood leads", office: OFFICE, on: false }], offices: [OFFICE] });
      case "read-job":
        return answered(m, { tool: "read-job", rev: office.rev, job: office.job, on: false, problems: checkFlowchartJob(office.job) });
      case "change-job": {
        if (ask.rev !== office.rev) return refused(m, { reason: "stale", says: "Your unsaved changes have changed since you read them.", rev: office.rev });
        const applied = applyFlowchartJobOperation(office.job, ask.operation);
        if (!applied.ok) return refused(m, { reason: "cannot", says: applied.says });
        office.job = applied.job;
        office.rev += 1;
        if (m.session) for (const id of applied.changed) office.marks.add(id);
        return answered(m, { tool: "change-job", rev: office.rev, changed: applied.changed, problems: checkFlowchartJob(office.job) });
      }
      case "save":
        office.saves.push(office.job);
        office.marks.clear();
        return answered(m, { tool: "save", save: randomUUID() });
      default:
        return refused(m, { reason: "cannot", says: "Not in this office." });
    }
  }
  return { office, answer };
}

test("an employee builder's session with real Claude Code: from Describe it, its agent reads the job and builds a small one through the builder's tools, as that session for that employee, and nothing is saved until the person says so; the save clears the marks, and also do X changes the job, marking the steps it changed and only those", async () => {
  const binary = await findClaude(process.env, process.platform, os.homedir());
  if (!binary) throw new Error("this test runs real Claude Code, and none was found on this computer");
  const api = await messagesApi();
  const c = await computer({ account: SAM });
  closing.push(() => c.close());
  const claudeDir = c.claudeDir;
  const home = path.join(c.root, "home");
  fs.mkdirSync(home, { recursive: true });
  // Its person's own CLAUDE.md, which the builder's agent must never see.
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(path.join(claudeDir, "CLAUDE.md"), PERSONAL_CLAUDE_MD);
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_)/i.test(key)));
  const env = { ...inherited, CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, CLAUDE_CODE_PLUGIN_CACHE_DIR: "", ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "isoplan-test-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
  const settings = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as EmployeeSettings & DriveSettings;
  const logs: string[] = [];
  const log = (text: string) => void logs.push(text);
  const scan = async (text: string) => (text.includes("SECRET") ? "test secret" : null);
  const { office, answer } = standInOffice();
  const sent: RunnerEmployeeBuilderMessage[] = [];
  const driven: DrivenMessage[] = [];

  // The runner's side, as main.ts puts it together.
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
    suggestion: () => null,
    promptFromSuggestion: async () => "",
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

  const turnsEnded = () => driven.filter((m) => m.kind === "turn-ended").length;
  const asked = () => office.asks.filter((m) => m.session !== undefined).map((m) => m.ask.tool);
  const instruct = (text: string) => driver.take(SERVER, { type: "drive", v: PROTOCOL_VERSION, by: SAM, id: randomUUID(), kind: "instruct", session, text });
  const arrowsOf = (job: FlowchartJob) => job.steps.flatMap((s) => s.waysOut.flatMap((w) => (w.to ? [`${s.id}→${w.to}`] : [])));

  // Describe it: the office starts the session on its person's computer with what they typed.
  c.take({ type: "employee-builder-session-start", v: PROTOCOL_VERSION, id: START, employee: EMPLOYEE, by: SAM, instruction: DESCRIBE });
  await until(() => sent.some((m) => m.type === "employee-builder-session-started"), 60000, "the session started");
  const started = sent.find((m) => m.type === "employee-builder-session-started")!;
  expect(started).toMatchObject({ id: START, employee: EMPLOYEE });
  const session = (started as { session: string }).session;
  expect(session).toMatch(/^claude-code:/);
  await until(() => turnsEnded() === 1, 240000, "the first turn ended");

  // The agent read the job and built it through the tools, as this session for this employee, on the builder's model.
  expect(asked()).toEqual(["read-job", "change-job", "change-job"]);
  for (const m of office.asks.filter((x) => x.session !== undefined)) expect(m).toMatchObject({ session, employee: EMPLOYEE });
  expect(arrowsOf(office.job)).toEqual([`start→${FIND}`, `${FIND}→${WRITE}`]);
  expect(api.bodies.filter(api.agents).every((b) => /sonnet/i.test(b.model))).toBe(true);
  // Isoplan's builder expert: the builder's tools alone (beside Claude Code's own placeholder, which does nothing), and nothing of its person's CLAUDE.md.
  expect([...new Set(api.bodies.filter(api.agents).flatMap((b) => (b.tools ?? []).map((t) => t.name)))].filter((name) => !name.startsWith(tool("")) && name !== "DeferredToolPlaceholder")).toEqual([]);
  expect(api.bodies.some((b) => JSON.stringify(b).includes(PERSONAL_CLAUDE_MD))).toBe(false);
  // Nothing saved: the job is the person's unsaved changes, every step the agent touched marked.
  expect(office.saves).toEqual([]);
  expect([...office.marks].sort()).toEqual(["start", FIND, WRITE].sort());

  // Told to save, it saves; the marks go.
  instruct(SAVE_IT);
  await until(() => turnsEnded() === 2, 240000, "the save turn ended");
  expect(asked().slice(3)).toEqual(["save"]);
  expect(office.saves).toEqual([office.job]);
  expect(office.marks.size).toBe(0);

  // Also do X: the job changes, and only the steps that change touched are marked.
  instruct(ALSO);
  await until(() => turnsEnded() === 3, 240000, "the also turn ended");
  expect(asked().slice(4)).toEqual(["change-job"]);
  expect(arrowsOf(office.job)).toEqual([`start→${FIND}`, `${FIND}→${WRITE}`, `${WRITE}→${LOG}`]);
  expect([...office.marks].sort()).toEqual([LOG, WRITE].sort());
  expect(office.saves).toHaveLength(1);

  // Every turn ended as it should, and everything the runner sent fits the protocol.
  expect(driven.flatMap((m) => (m.kind === "turn-ended" ? [m.outcome] : []))).toEqual(["done", "done", "done"]);
  for (const m of sent) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});
