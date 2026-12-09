// A builder-made employee end to end with real Claude Code (isoplan-app#450), in the rig
// employee-run.e2e.test.ts runs card-made employees in: a stand-in Messages API (ANTHROPIC_BASE_URL,
// a dummy key, an empty Claude folder, nonessential traffic off, this session's own Claude Code and
// Anthropic variables stripped), a stand-in MCP server of its owner's own, and a stand-in office over
// this computer's record link (expert-stack-fixture.ts). The runner's builder-made side is put
// together as main.ts puts it: the tools connected here (read with no model request), the registry,
// each employee's trunk, schedule and runs, and the office's link, every message parsed with the
// protocol's schemas. Its job has an AI step, a tool step on the stand-in MCP server, a for each, an
// if/else, a switch, counters and a review step: one step fails and takes its way out for failing,
// the review step is answered each way, and the runner is restarted twice, each time while paths
// wait: once while an AI step that only reads runs, which runs again, and once while the tool step
// runs, which doesn't. A trial run of the same job, before any save (isoplan-app#451), sends
// nothing: its tool step on the stand-in MCP server only shows, and its record says what it would
// have sent. No process is started for the tools, so none could open a window.

import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { DataLayerMessageSchema, FlowchartJobSchema, newFlowchartJob, newFlowchartStep, PROTOCOL_VERSION, whatAStepDoesInATrialRun, withTheWaysOutOfItsKind, type EmployeeReviewWaitingMessage, type FlowchartStep, type FlowchartStepInput, type FlowchartStepKind, type FlowchartVariable, type RunRecordStep } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { createRunGit } from "../handoff/git.js";
import { computerJobDefaultsOf, createBuilderEmployeeLink } from "./builder-employee-link.js";
import { createBuilderEmployeeRuns } from "./builder-employee-runs.js";
import { createBuilderEmployees } from "./builder-employees.js";
import { findClaude } from "./claude-binary.js";
import { createConnectedToolsHere } from "./connected-tools-here.js";
import { GIVE_OUTPUTS_TOOL } from "./employee-claude.js";
import { until } from "./employee-fixture.js";
import { createEmployeeTools } from "./employee-tools.js";
import type { EmployeeSettings } from "./employee.js";
import { computer, directoryOf, SAM, SERVER } from "./expert-stack-fixture.js";
import { STOPPED_WHILE_IT_RAN } from "./flowchart-restart.js";
import { flowchartRunDir, readFlowchartRun } from "./flowchart-run-state.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 480000 });

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const KEY = "harbour-outreach";
const EMPLOYEE = "3f6b1c2d-8a4e-4b7f-9c1d-2e3f4a5b6c7d";
const SAVE = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const TRIAL = "5c4d3e2f-1a0b-4c9d-8e7f-6a5b4c3d2e1f";
const CRM_TOOL = "mcp__crm__log_email";
/** What each company's research finds; Northgate's site is down, so its research fails. */
const COMPANIES: Record<string, { size: number; stage: "new" | "met" } | "fails"> = {
  "Brightwater Studio": { size: 12, stage: "new" },
  "Harbour & Pine": { size: 30, stage: "new" },
  "Northgate Bakery": "fails",
  "Kestrel Labs": { size: 4, stage: "new" },
  "Fenwick & Co": { size: 20, stage: "met" },
  "Oakridge Press": { size: 15, stage: "new" },
  "Larkspur Tea": { size: 25, stage: "new" },
};
const CORRECTION = "Mention their harbour-side office.";

type Block = { type: string; text?: string; name?: string; content?: unknown };
type Body = { model: string; stream?: boolean; tools?: { name: string }[]; messages: { role: string; content: string | Block[] }[] };
const textOf = (content: Body["messages"][number]["content"]) => (typeof content === "string" ? content : content.flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n"));
const all = (b: Body) => b.messages.map((m) => textOf(m.content)).join("\n");
const toolResults = (b: Body) => b.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content.filter((c) => c.type === "tool_result")));
const stepOf = (b: Body) => /A step of today's run of your job: "([^"]+)"/.exec(all(b))?.[1] ?? null;
const valueIn = (said: string, name: string) => JSON.parse(new RegExp(`- ${name}: (".*")`).exec(said)?.[1] ?? "null") as string | null;

type Reply = { text: string } | { tool: string; input: Record<string, unknown> } | "hold";

/** A stand-in Messages API: every request kept; each answered by its step and how many tool results it has; the first research of Kestrel Labs, and the first log of Brightwater Studio's email, never answered. */
async function messagesApi() {
  const bodies: Body[] = [];
  const held: string[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8").on("data", (piece: string) => (raw += piece));
    request.on("end", () => {
      if (!request.url?.startsWith("/v1/messages")) return void response.writeHead(404).end();
      if (request.url.startsWith("/v1/messages/count_tokens")) return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 1000 }));
      const b = JSON.parse(raw) as Body;
      bodies.push(b);
      const reply = replyTo(b);
      if (reply === "hold") return void held.push(stepOf(b)!);
      const usage = { input_tokens: 20000, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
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

  function replyTo(b: Body): Reply {
    const said = all(b);
    const done = toolResults(b).length > 0;
    const gives = (outputs: Record<string, unknown>): Reply => (done ? { text: "done" } : { tool: GIVE_OUTPUTS_TOOL, input: { outputs } });
    const company = valueIn(said, "Company") ?? "";
    switch (stepOf(b)) {
      case "Find the companies":
        return gives({ Companies: Object.keys(COMPANIES) });
      case "Research the company": {
        const found = COMPANIES[company]!;
        if (found === "fails") return { text: "<failed>Its site is down.</failed>" };
        if (company === "Kestrel Labs" && !held.includes("Research the company")) return "hold";
        return gives({ Size: found.size, Stage: found.stage });
      }
      case "Write the email":
        return gives({ Email: `Hello ${company}, a question about your work.` });
      case "Rewrite the email":
        return gives({ Email: `Hello again ${company}. ${valueIn(said, "Correction")}` });
      case "Log the email": {
        if (done) return { text: "done" };
        const input = JSON.parse(/with exactly this input:\n\n([\s\S]*?)\n\nWhere/.exec(said)![1]!) as { text: string };
        if (input.text.includes("Brightwater") && !held.includes("Log the email")) return "hold";
        return { tool: CRM_TOOL, input };
      }
    }
    return { text: said.includes("Reply with only the word: ready") ? "ready" : "ok" };
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies, held, asking: (step: string) => bodies.filter((b) => stepOf(b) === step) };
}

/** A stand-in MCP server of its owner's own, over HTTP as Claude Code connects one: one tool, `log_email`, each call kept. */
async function crmServer() {
  const logged: unknown[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8").on("data", (piece: string) => (raw += piece));
    request.on("end", () => {
      if (request.method !== "POST") return void response.writeHead(405).end();
      const m = JSON.parse(raw) as { id?: number; method: string; params?: { protocolVersion?: string; arguments?: unknown } };
      if (m.id === undefined) return void response.writeHead(202).end();
      const result =
        m.method === "initialize"
          ? { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "crm", version: "stand-in" } }
          : m.method === "tools/list"
            ? { tools: [{ name: "log_email", description: "Logs an email in the CRM.", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } }] }
            : m.method === "tools/call"
              ? (logged.push(m.params?.arguments), { content: [{ type: "text", text: "Logged." }] })
              : {};
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, logged };
}

/** A step of `kind` with an arrow from each way out named in `to`. */
function s(kind: FlowchartStepKind, id: string, to: Record<string, string | null>, fields: object = {}): FlowchartStep {
  const first = newFlowchartStep(kind, id);
  const ids = [...new Set([...Object.keys(to), ...first.waysOut.map((w) => w.id)])];
  const waysOut = ids.map((w) => ({ id: w, label: first.waysOut.find((x) => x.id === w)?.label ?? w, to: to[w] ?? null }));
  return withTheWaysOutOfItsKind({ ...first, ...fields, waysOut } as FlowchartStepInput);
}
const v = (id: string, type: FlowchartVariable["type"], options?: string[]): FlowchartVariable => ({ id, name: id[0]!.toUpperCase() + id.slice(1), type, ...(options && { options }) });

/** For each company: research it (its way out for failing counted), and write to the big new ones; the email is reviewed, approved ones logged in the CRM, rejected ones rewritten. */
const JOB = FlowchartJobSchema.parse({
  ...newFlowchartJob("Harbour outreach"),
  schedule: { every: "day", at: "09:00", timeZone: "UTC" },
  rules: ["Write as Adam does: short and warm."],
  variables: [v("companies", "list"), v("company", "text"), v("size", "number"), v("stage", "one-of", ["new", "met"]), v("email", "text"), v("answer", "text"), v("correction", "text"), v("why", "text"), v("failures", "number"), v("small", "number"), v("met", "number"), v("logged", "number"), v("unanswered", "number")],
  steps: [
    s("start", "start", { next: "find" }),
    s("ai", "find", { next: "each" }, { title: "Find the companies", brief: "List the companies to write to this week.", outputs: ["companies"] }),
    s("for-each", "each", { each: "research" }, { title: "Each company", list: "companies", each: "company" }),
    s("ai", "research", { next: "big", failed: "count-failures" }, { title: "Research the company", brief: "Find its size and whether we have met it.", inputs: ["company"], outputs: ["size", "stage"], tools: ["Read"], givesWhyItFailed: "why" }),
    s("counter", "count-failures", {}, { title: "Count failures", counts: "failures" }),
    s("if-else", "big", { true: "stage", else: "count-small" }, { title: "More than ten people?", variable: "size", test: "is-more-than", with: { fixed: 10 } }),
    s("counter", "count-small", {}, { title: "Count small ones", counts: "small" }),
    s("switch", "stage", { new: "write", met: "count-met" }, { title: "Which stage?", variable: "stage" }),
    s("counter", "count-met", {}, { title: "Count met ones", counts: "met" }),
    s("ai", "write", { next: "review" }, { title: "Write the email", brief: "Write a short first email.", inputs: ["company"], outputs: ["email"] }),
    s("review", "review", { approve: "log", reject: "rewrite", "no-answer": "count-unanswered" }, { title: "Review: the email", shows: ["company", "email"], canChange: ["email"], givesTheAnswer: "answer", givesTheCorrection: "correction", waitsForHours: 2 }),
    s("ai", "rewrite", { next: "review" }, { title: "Rewrite the email", brief: "Rewrite the email as the correction says.", inputs: ["company", "email", "correction"], outputs: ["email"] }),
    s("tool", "log", { next: "count-logged" }, { title: "Log the email", tool: CRM_TOOL, inputs: [{ name: "text", from: { variable: "email" } }] }),
    s("counter", "count-logged", {}, { title: "Count logged ones", counts: "logged" }),
    s("counter", "count-unanswered", {}, { title: "Count unanswered ones", counts: "unanswered" }),
  ],
});

/** Each line as `step[which one of the list]→way out`, or why it has none. */
const went = (lines: RunRecordStep[]) => lines.map((l) => `${l.step}${l.of ? `[${l.of.map((x) => x.n).join(".")}]` : ""}→${l.cutShortByARestart ? (l.failed ? "cut short, ended" : "cut short, runs again") : (l.wayOut ?? (l.waits ? "waits" : "ends"))}`);

/** The rig, set up once a test: real Claude Code with a Claude folder of its own, the stand-in API, its owner's own stand-in MCP server, and everything sent to the stand-in office. */
async function rig() {
  const binary = await findClaude(process.env, process.platform, os.homedir());
  if (!binary) throw new Error("this test runs real Claude Code, and none was found on this computer");
  const api = await messagesApi();
  const crm = await crmServer();
  const root = tempRoot();
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const claudeDir = path.join(root, "claude");
  // Its owner's own MCP server, in the Claude folder's config as `claude mcp add --scope user` writes it.
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({ mcpServers: { crm: { type: "http", url: crm.url } } }));
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_)/i.test(key)));
  const env = { ...inherited, CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, CLAUDE_CODE_PLUGIN_CACHE_DIR: "", ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "isoplan-test-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
  const base = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as EmployeeSettings;
  const settings: EmployeeSettings = base;
  const clock = { t: Date.parse("2026-12-08T08:00:00Z") };
  const logs: string[] = [];
  const log = (text: string) => void logs.push(text);
  const scan = async (text: string) => (text.includes("SECRET") ? "test secret" : null);
  // Everything sent to the office, across restarts.
  const office: RunnerEmployeeBuilderMessage[] = [];
  const of = <T extends RunnerEmployeeBuilderMessage["type"]>(type: T) => office.filter((m): m is Extract<RunnerEmployeeBuilderMessage, { type: T }> => m.type === type);

  /** The runner's builder-made side, as main.ts puts it together, over this Claude folder. */
  async function runner() {
    const c = await computer({ root, account: SAM });
    const tools = createEmployeeTools({ log });
    await tools.start();
    const connected = createConnectedToolsHere({ binary: async () => binary, env, claudeDir, claudeConfigFile: path.join(claudeDir, ".claude.json"), folder: path.join(c.isoplanDir, "runner", "connected-tools"), scan, timeoutMs: async () => 60000, lookMs: 3600000, log });
    const registry = createBuilderEmployees({ employeesDir: c.file("employees"), expertHasKey: () => false, cardMadeHasKey: () => false, connectedTools: () => connected.settled(), scan, log, now: () => clock.t });
    await registry.start();
    let link: ReturnType<typeof createBuilderEmployeeLink> | null = null;
    const runs = createBuilderEmployeeRuns({
      employees: registry,
      employeesDir: c.file("employees"),
      logsDir: c.file("logs"),
      projectsDir: path.join(claudeDir, "projects"),
      appDir: modDir,
      binary: async () => binary,
      settings: async () => settings,
      git: createRunGit(),
      gitTimeoutMs: async () => 20000,
      // Its job's AI step names no repo.
      checkoutOf: async () => null,
      tools,
      account: SAM.id,
      expertSubject: () => "none",
      ask: async () => "No experts here.",
      connectedTools: () => connected.current(),
      send: (_server, m) => link?.sendNow(m) ?? false,
      scan,
      check: async () => ({ ok: true }),
      env,
      log,
      now: () => clock.t,
      tickMs: null,
    });
    await runs.start();
    link = createBuilderEmployeeLink({ server: SERVER, recordLink: c.links.get(SERVER)!, employees: registry, defaults: async () => computerJobDefaultsOf(settings.employees), connectedTools: connected, reviews: runs.reviews, runs, records: runs.records, storage: runs.storage, send: (m) => {
        office.push(m);
        // The office has nothing kept of what a step learned.
        if (m.type === "employee-storage-request") setImmediate(() => c.take({ type: "employee-storage-answer", v: PROTOCOL_VERSION, id: m.id, revision: 0 }));
        return true;
      }, log, checkMs: 3600000 });
    link.onOpen();
    // The office's first directory says it takes builder-made employees.
    c.take({ ...directoryOf([]), employees: true, employeeBuilder: true });
    const close = async () => {
      link!.stop();
      runs.close();
      connected.stop();
      await tools.stop();
      await c.close();
    };
    closing.push(close);
    return { c, runs, close, running: () => runs.get(KEY) };
  }

  type Runner = Awaited<ReturnType<typeof runner>>;
  const waitingFor = (company: string) => of("employee-review-waiting").filter((m) => m.shows.some((x) => x.value === company));
  const answer = async (r: Runner, waiting: EmployeeReviewWaitingMessage, wayOut: string, more: Record<string, unknown> = {}) => {
    r.c.take({ type: "employee-review-answered", v: PROTOCOL_VERSION, id: waiting.id, employee: EMPLOYEE, wayOut, by: SAM, at: new Date(clock.t).toISOString(), ...more });
    await until(() => of("employee-review-answer-applied").some((m) => m.id === waiting.id), 30000, `${wayOut} applied`);
    expect(of("employee-review-answer-applied").filter((m) => m.id === waiting.id).at(-1)).toEqual({ type: "employee-review-answer-applied", v: PROTOCOL_VERSION, id: waiting.id, employee: EMPLOYEE });
  };

  return { api, crm, claudeDir, clock, office, of, runner, waitingFor, answer };
}

test("a builder-made employee with real Claude Code: its saved job reaches the computer and its trunk grounds; its run walks a for each through an AI step, an if/else, a switch, counters and a review step, a failing step takes its way out for failing, each answer carries its path on, a tool step uses its owner's own MCP tool, and a runner restarted while a step runs resumes it when it only reads and ends it when it may send, the record lines saying which", async () => {
  const { api, crm, claudeDir, clock, office, of, runner, waitingFor, answer } = await rig();
  const runDir = () => {
    const runs = path.join(claudeDir, "isoplan", "employees", KEY, "runs");
    return flowchartRunDir(path.join(claudeDir, "isoplan", "employees", KEY), fs.readdirSync(runs)[0]!);
  };
  const lines = async () => (await readFlowchartRun(runDir(), () => {}))!.lines();
  let r = await runner();
  // The tools connected here are read with no model request.
  await until(() => of("connected-tools").some((m) => m.tools.some((t) => t.name === CRM_TOOL)), 120000, "the connected tools sent");
  expect(api.bodies).toEqual([]);

  // The office's saved job is written and answered; its trunk grounds.
  r.c.take({ type: "employee-job", v: PROTOCOL_VERSION, employee: EMPLOYEE, key: KEY, save: SAVE, on: true, job: JOB });
  await until(() => of("employee-job-applied").length === 1, 30000, "the saved job applied");
  expect(of("employee-job-applied")[0]).toEqual({ type: "employee-job-applied", v: PROTOCOL_VERSION, employee: EMPLOYEE, save: SAVE, on: true, nextRunAt: "2026-12-08T09:00:00.000Z" });
  await until(() => r.running()?.trunk.state().state === "ready", 240000, "its trunk grounded");

  // Its run, due at 09:00: the runner stops while Kestrel Labs' research runs, with two emails waiting.
  clock.t = Date.parse("2026-12-08T09:01:00Z");
  await r.runs.tick();
  await until(() => api.held.length === 1, 240000, "Kestrel Labs' research under way");
  expect(waitingFor("Brightwater Studio")).toHaveLength(1);
  expect(waitingFor("Harbour & Pine")).toHaveLength(1);
  await r.close();

  // Restarted: the research only reads, so it runs again, and the run walks on to its end.
  r = await runner();
  await until(() => r.running()?.runs.listing().ended.length === 1, 240000, "the run resumed to its end");
  expect(r.running()!.runs.listing().ended[0]).toMatchObject({ outcome: "ran" });
  expect(waitingFor("Oakridge Press")).toHaveLength(1);
  expect(waitingFor("Larkspur Tea")).toHaveLength(1);
  // What waited was sent again to the office on the new link.
  expect(waitingFor("Brightwater Studio").length).toBeGreaterThan(1);

  // Brightwater's email approved with a change: the runner stops while the tool step logs it.
  await answer(r, waitingFor("Brightwater Studio")[0]!, "approve", { changed: { email: "Hi Brightwater, one question." } });
  await until(() => api.held.length === 2, 240000, "Brightwater's email being logged");
  await r.close();

  // Restarted: logging may send, so it isn't run again, and only that path ends.
  r = await runner();
  await until(async () => (await lines()).some((l) => l.step === "log" && l.cutShortByARestart), 60000, "the tool step ended");
  // Harbour's rejected with a correction, rewritten, waits again, and is approved and logged; Oakridge's skipped; Larkspur's time passes.
  await answer(r, waitingFor("Harbour & Pine")[0]!, "reject", { correction: CORRECTION });
  await until(() => waitingFor("Harbour & Pine").some((m) => m.shows.some((x) => x.value === `Hello again Harbour & Pine. ${CORRECTION}`)), 240000, "Harbour's email rewritten");
  await answer(r, waitingFor("Harbour & Pine").at(-1)!, "approve");
  await until(async () => (await lines()).some((l) => l.step === "count-logged"), 240000, "Harbour's email logged");
  await answer(r, waitingFor("Oakridge Press")[0]!, "skip");
  clock.t += 3 * 3600000;
  await r.runs.tick();
  await r.runs.settled();
  await until(async () => (await lines()).some((l) => l.step === "count-unanswered"), 30000, "Larkspur's time passed");

  expect(went(await lines())).toEqual([
    "start→next", "find→next",
    "each[0]→each", "research[0]→next", "big[0]→true", "stage[0]→new", "write[0]→next", "review[0]→waits",
    "each[1]→each", "research[1]→next", "big[1]→true", "stage[1]→new", "write[1]→next", "review[1]→waits",
    "each[2]→each", "research[2]→failed", "count-failures[2]→next",
    "each[3]→each", "research[3]→cut short, runs again", "research[3]→next", "big[3]→else", "count-small[3]→next",
    "each[4]→each", "research[4]→next", "big[4]→true", "stage[4]→met", "count-met[4]→next",
    "each[5]→each", "research[5]→next", "big[5]→true", "stage[5]→new", "write[5]→next", "review[5]→waits",
    "each[6]→each", "research[6]→next", "big[6]→true", "stage[6]→new", "write[6]→next", "review[6]→waits",
    "each→done",
    "review[0]→approve", "log[0]→cut short, ended",
    "review[1]→reject", "rewrite[1]→next", "review[1]→waits", "review[1]→approve", "log[1]→next", "count-logged[1]→next",
    "review[5]→skip",
    "review[6]→no-answer", "count-unanswered[6]→next",
  ]);
  const record = await lines();
  // The failing step was tried again, then took its way out for failing, giving why.
  expect(record.find((l) => l.step === "research" && l.wayOut === "failed")).toMatchObject({ tries: 2, failed: "Its site is down.", gaveOut: [{ name: "Why", variable: "why", value: "Its site is down." }] });
  expect(record.find((l) => l.step === "log" && l.cutShortByARestart)!.failed).toBe(STOPPED_WHILE_IT_RAN);
  // The tool step used its owner's own tool once, with the rewritten email, on the tool steps' model.
  expect(crm.logged).toEqual([{ text: `Hello again Harbour & Pine. ${CORRECTION}` }]);
  expect(api.asking("Log the email").every((b) => /haiku/i.test(b.model))).toBe(true);
  // Every step's request offers the grounding's tools, byte for byte, so each fork reads its trunk from the cache.
  const toolsOf = (b: Body) => JSON.stringify(b.tools ?? []);
  const grounding = api.bodies.find((b) => all(b).includes("Reply with only the word: ready"))!;
  for (const b of api.bodies.filter((x) => stepOf(x) !== null)) expect(toolsOf(b)).toBe(toolsOf(grounding));
  // The run's own variables: the counters of its own paths; a path carried on after an answer counts on its own copy.
  expect((await readFlowchartRun(runDir(), () => {}))!.variables()).toMatchObject({ failures: 1, small: 1, met: 1, logged: 0, unanswered: 0 });
  expect(of("employee-reviews-still-waiting").at(-1)).toMatchObject({ ids: [] });
  for (const m of office) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});

test("a trial run with real Claude Code sends nothing: the tool step that would log each email in its owner's own CRM makes no call there and asks no model, its record line showing what it would have logged; the steps that only read or write run, each list goes through its first two, what its review steps show waits marked trial and carries on as answered; and once the office has its record, nothing of it is left on the computer", async () => {
  const { api, crm, claudeDir, of, runner, waitingFor, answer } = await rig();
  const r = await runner();
  await until(() => of("connected-tools").some((m) => m.tools.some((t) => t.name === CRM_TOOL)), 120000, "the connected tools sent");

  // As the office fills it: the steps that only read or write do it, the one using the CRM only shows.
  const tools = of("connected-tools").at(-1)!.tools;
  const stepsInTrialRun = Object.fromEntries(JOB.steps.flatMap((x) => (x.kind === "ai" || x.kind === "tool" ? [[x.id, whatAStepDoesInATrialRun(x, tools)] as const] : [])));
  expect(stepsInTrialRun).toEqual({ find: "do-it", research: "do-it", write: "do-it", rewrite: "do-it", log: "only-show" });

  // Tried before any save: no job file on this computer.
  r.c.take({ type: "employee-trial-run", v: PROTOCOL_VERSION, id: TRIAL, employee: EMPLOYEE, key: KEY, by: SAM, job: JOB, stepsInTrialRun, firstOfEachList: 2 });
  await until(() => of("employee-run-started").length === 1, 30000, "the trial run started");
  expect(of("employee-run-started")[0]).toEqual({ type: "employee-run-started", v: PROTOCOL_VERSION, id: TRIAL, employee: EMPLOYEE, run: TRIAL });
  await until(() => waitingFor("Brightwater Studio").length > 0 && waitingFor("Harbour & Pine").length > 0, 240000, "both emails wait");
  for (const m of of("employee-review-waiting")) expect(m).toMatchObject({ run: TRIAL, trial: true });
  expect(of("employee-review-waiting").some((m) => "save" in m)).toBe(false);

  const pieces = () => [...new Map(of("employee-run-record").filter((m) => m.run === TRIAL).map((m) => [m.n, m])).values()].sort((a, b) => a.n - b.n);
  const lines = () => pieces().flatMap((m) => m.steps);
  await answer(r, waitingFor("Brightwater Studio")[0]!, "approve");
  await until(() => lines().some((l) => l.step === "count-logged"), 60000, "Brightwater's path ended");
  await answer(r, waitingFor("Harbour & Pine")[0]!, "approve");
  await until(() => lines().filter((l) => l.step === "count-logged").length === 2, 60000, "Harbour's path ended");

  expect(went(lines())).toEqual([
    "start→next", "find→next",
    "each[0]→each", "research[0]→next", "big[0]→true", "stage[0]→new", "write[0]→next", "review[0]→waits",
    "each[1]→each", "research[1]→next", "big[1]→true", "stage[1]→new", "write[1]→next", "review[1]→waits",
    "each→done",
    "review[0]→approve", "log[0]→next", "count-logged[0]→next",
    "review[1]→approve", "log[1]→next", "count-logged[1]→next",
  ]);
  // Nothing was logged in the CRM, and the step that would have was never put to a model: its record shows what it would have sent.
  expect(crm.logged).toEqual([]);
  expect(api.asking("Log the email")).toEqual([]);
  expect(lines().filter((l) => l.step === "log")).toEqual([
    expect.objectContaining({ onlyShown: true, tookIn: [{ name: "text", variable: "email", value: "Hello Brightwater Studio, a question about your work." }], gaveOut: [] }),
    expect.objectContaining({ onlyShown: true, tookIn: [{ name: "text", variable: "email", value: "Hello Harbour & Pine, a question about your work." }], gaveOut: [] }),
  ]);
  expect(lines().filter((l) => l.onlyShown).map((l) => l.step)).toEqual(["log", "log"]);
  expect(api.asking("Research the company")).not.toHaveLength(0);
  // A trial run's record: marked trial, with no save and no scheduled time, started by its person.
  expect(pieces().every((p) => p.trial === true && p.save === undefined && p.scheduledFor === undefined)).toBe(true);
  expect(pieces()[0]!.started).toMatchObject({ by: "person" });
  expect(pieces().some((p) => p.ended?.how === "ran")).toBe(true);

  // Once the office has every piece, the trial run, its own trunk and its employee's folder go.
  const employeeDir = path.join(claudeDir, "isoplan", "employees", KEY);
  expect(fs.existsSync(path.join(employeeDir, "trial-runs", TRIAL))).toBe(true);
  for (const p of pieces()) r.c.take({ type: "employee-run-record-received", v: PROTOCOL_VERSION, employee: EMPLOYEE, run: TRIAL, n: p.n });
  await until(async () => (await r.runs.tick(), !fs.existsSync(employeeDir)), 30000, "the trial run's folder removed");
  expect(fs.existsSync(path.join(claudeDir, "isoplan", "employees", `${KEY}.json`))).toBe(false);
  for (const m of of("employee-run-record")) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});
