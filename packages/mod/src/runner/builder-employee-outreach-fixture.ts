// The rig the outreach job (the protocol's outreachFlowchartJob) runs in end to end with real Claude
// Code, shared by builder-employee-outreach.e2e.test.ts, flowchart-review.e2e.test.ts and
// builder-job-template.e2e.test.ts: a stand-in
// Messages API (ANTHROPIC_BASE_URL, a dummy key, an empty Claude folder, nonessential traffic off,
// this session's own Claude Code and Anthropic variables stripped), and a stand-in office over this
// computer's record link (expert-stack-fixture.ts) that keeps the employee's storage: values by key,
// and what each step learned by its id with its revision. Its owner's Gmail and CRM are stand-in MCP
// servers of their own, `gmail` and `attio`: a claude.ai connector loads only with a claude.ai login
// (isoplan-app#413), which the rig never uses, so the job's Gmail tools are named as the `gmail`
// server's (outreachJob); with `connected: false` they are left out of its Claude folder, so nothing
// is connected. With `agent`, the stand-in API plays an employee builder's agent too, and a runner
// given `builder` answers its asks from a stand-in office and carries its session, put together as
// main.ts does (builder-session.e2e.test.ts). No process is started for the tools, and every process
// is started hidden, so none could open a window. Each test file calls closeAll after each test.

import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { outreachFlowchartJob, PROTOCOL_VERSION, type DrivenMessage, type EmployeeBuilderAnswerMessage, type EmployeeBuilderRequestMessage, type EmployeeReviewWaitingMessage, type EmployeeStorageAnswerMessage, type EmployeeStorageRequestMessage, type FlowchartJob, type FlowchartValue, type RunRecordStep, type WhatAStepLearned } from "@isoplan/protocol";
import { expect } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { createRunGit } from "../handoff/git.js";
import { computerJobDefaultsOf, createBuilderEmployeeLink } from "./builder-employee-link.js";
import { createBuilderEmployeeRuns } from "./builder-employee-runs.js";
import { createBuilderEmployees } from "./builder-employees.js";
import { builderMcpFor, createBuilderSessions } from "./builder-session.js";
import { createBuilderTools } from "./builder-tools.js";
import { findClaude } from "./claude-binary.js";
import { createConnectedToolsHere } from "./connected-tools-here.js";
import { GIVE_OUTPUTS_TOOL } from "./employee-claude.js";
import { until } from "./employee-fixture.js";
import { createEmployeeTools } from "./employee-tools.js";
import type { EmployeeSettings } from "./employee.js";
import { computer, directoryOf, SAM, SERVER } from "./expert-stack-fixture.js";
import { flowchartRunDir, readFlowchartRun } from "./flowchart-run-state.js";
import { fill } from "./prompts.js";
import { createRegistry, registryPath } from "./registry.js";
import { loadPatterns } from "./scan.js";
import { createDriver, type DriveSettings } from "./session.js";
import { createCheckBeforeItLeaves } from "./what-was-learned-before-it-leaves.js";

const closing: (() => Promise<unknown>)[] = [];
/** Closes everything the last test's rig opened, the last opened first. */
export async function closeAll() {
  for (const close of closing.splice(0).reverse()) await close();
}

export const KEY = "outreach";
export const EMPLOYEE = "6e5d4c3b-2a1f-4e0d-9c8b-7a6f5e4d3c2b";
export const SAVES = ["1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f", "3d4e5f6a-7b8c-4d9e-8f1a-2b3c4d5e6f7a"];
const SEND = "mcp__gmail__send_message";
const RECORD = "mcp__attio__upsert-record";
/** What each place's search finds, by the place reached before it: one agency, and the next place. */
const PLACES: Record<string, { agency: string; place: string; person: string }> = {
  "": { agency: "harbour-pine.example", place: "Leeds", person: "Ana Pine" },
  Leeds: { agency: "kestrel-web.example", place: "Sheffield", person: "Ben Kestrel" },
  Sheffield: { agency: "fenwick-digital.example", place: "York", person: "Cara Fenwick" },
};
export const CORRECTION = "Too stiff. Open with what caught our eye, and use their first name.";
/** What the writing step learns from CORRECTION. */
export const LEARNED: WhatAStepLearned = { rules: ["Open with what caught our eye, and greet them by first name."], examples: ["Hi Ana, I saw your harbour-side office on your site."] };

type Block = { type: string; text?: string; name?: string; id?: string; tool_use_id?: string; content?: unknown };
export type Body = { model: string; stream?: boolean; system?: string | Block[]; tools?: { name: string }[]; messages: { role: string; content: string | Block[] }[] };
const textOf = (content: Body["messages"][number]["content"]) => (typeof content === "string" ? content : content.flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n"));
export const all = (b: Body) => b.messages.map((m) => textOf(m.content)).join("\n");
const toolResults = (b: Body) => b.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content.filter((c) => c.type === "tool_result")));
const stepOf = (b: Body) => /A step of today's run of your job: "([^"]+)"/.exec(all(b))?.[1] ?? null;
export const valueIn = (said: string, name: string) => JSON.parse(new RegExp(`- ${name}: (".*")`).exec(said)?.[1] ?? "null") as string | null;
/** The rules an AI step's prompt says it learned, as its prompt lists them. */
export const learnedRulesIn = (said: string) => /What it learned from its owner's corrections\. Rules:\n\n([\s\S]*?)\n\nExamples:/.exec(said)?.[1] ?? null;

export type Reply = { text: string } | { tool: string; input: Record<string, unknown> };

/** A stand-in Messages API: every request kept; each answered by `agent` when it answers, else by its step and whether it has a tool result yet. `asking` gives each process's first request of a step. */
async function messagesApi(agent?: (b: Body) => Reply | null) {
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
    const asAgent = agent?.(b);
    if (asAgent) return asAgent;
    const said = all(b);
    const done = toolResults(b).length > 0;
    const gives = (outputs: Record<string, unknown>): Reply => (done ? { text: "done" } : { tool: GIVE_OUTPUTS_TOOL, input: { outputs } });
    const agency = valueIn(said, "This agency") ?? "";
    const found = Object.values(PLACES).find((p) => p.agency === agency);
    switch (stepOf(b)) {
      case "Find agencies in the next place": {
        const next = PLACES[valueIn(said, "Place reached") ?? ""]!;
        return gives({ Agencies: [next.agency], Place: next.place, "Last place on the list": false });
      }
      case "Does it qualify?":
        return gives({ Qualifies: true, Why: "A web agency of twelve people." });
      case "Find a named person with a published address":
        return gives({ Person: found!.person, Address: `hello@${agency}`, "Page it is on": `https://${agency}/team`, "Address found": true });
      case "Find what caught our eye":
        return gives({ "Opening sentence": `I saw your harbour-side office on your site.`, "Its link": `https://${agency}/about` });
      case "Write the email": {
        // Written as what it learned says: the email written again shows it.
        const first = found!.person.split(" ")[0];
        const next = { A: "B", B: "C", C: "A" }[valueIn(said, "Last template used") ?? "C"];
        const email = learnedRulesIn(said)!.includes(LEARNED.rules[0]!) ? `Hi ${first}, ${valueIn(said, "Opening sentence")}` : `Dear ${found!.person}, we build websites.`;
        return gives({ Subject: "A question about your site", Email: email, Template: next });
      }
      case "Learn from the correction":
        return gives({ "write-the-email": LEARNED });
      case "List the companies still waiting":
        return gives({ "Companies waiting": [] });
      case "Send it from Gmail":
      case "Record it in the CRM": {
        if (done) return { text: "done" };
        const tool = /It uses one tool, (\S+), once\./.exec(said)![1]!;
        return { tool, input: JSON.parse(/with exactly this input:\n\n([\s\S]*?)\n\nWhere/.exec(said)![1]!) as Record<string, unknown> };
      }
    }
    return { text: said.includes("Reply with only the word: ready") ? "ready" : "ok" };
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies, asking: (step: string) => bodies.filter((b) => stepOf(b) === step && toolResults(b).length === 0) };
}

/** A stand-in MCP server of `name`, over HTTP as Claude Code connects one: `tools`, each call kept. */
async function mcpServer(name: string, tools: string[]) {
  const calls: { tool: string; input: unknown }[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8").on("data", (piece: string) => (raw += piece));
    request.on("end", () => {
      if (request.method !== "POST") return void response.writeHead(405).end();
      const m = JSON.parse(raw) as { id?: number; method: string; params?: { protocolVersion?: string; name?: string; arguments?: unknown } };
      if (m.id === undefined) return void response.writeHead(202).end();
      const result =
        m.method === "initialize"
          ? { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name, version: "stand-in" } }
          : m.method === "tools/list"
            ? { tools: tools.map((t) => ({ name: t, description: `${t}, a stand-in.`, inputSchema: { type: "object" } })) }
            : m.method === "tools/call"
              ? (calls.push({ tool: m.params!.name!, input: m.params?.arguments }), { content: [{ type: "text", text: "Done." }] })
              : {};
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, calls };
}

/** The stand-in office's storage of the employee: values by key, and what each step learned by its id with its revision. */
function officeStorage() {
  const values = new Map<string, FlowchartValue>();
  const learned = new Map<string, { learned: WhatAStepLearned; revision: number }>();
  const answer = (m: EmployeeStorageRequestMessage): Partial<EmployeeStorageAnswerMessage> => {
    if (m.learnedBy !== undefined) {
      const had = learned.get(m.learnedBy);
      if (m.op === "get") return had ? { found: true, ...had } : { revision: 0 };
      const now = had?.revision ?? 0;
      if (m.ifRevision !== now) return { refused: "changed-meanwhile" };
      learned.set(m.learnedBy, { learned: m.learned!, revision: now + 1 });
      return { revision: now + 1 };
    }
    const key = m.key!;
    const had = values.has(key);
    if (m.op === "get") return had ? { found: true, value: values.get(key) } : {};
    if (m.op === "remove") return values.delete(key) ? { found: true } : {};
    if (m.op === "add") {
      if (had && typeof values.get(key) !== "number") return { refused: "not-a-number" };
      values.set(key, ((values.get(key) as number | undefined) ?? 0) + (m.value as number));
      return { ...(had && { found: true as const }), value: values.get(key) };
    }
    values.set(key, m.value!);
    return {};
  };
  return { values, learned, answer };
}

/** Each line as `step[which one of the list]→way out`, or why it has none. */
export const went = (lines: RunRecordStep[]) => lines.map((l) => `${l.step}${l.of ? `[${l.of.map((x) => x.n).join(".")}]` : ""}→${l.wayOut ?? (l.waits ? "waits" : "ends")}`);

/**
 * The rig, set up once a test: real Claude Code with a Claude folder of its own, the stand-in API, its
 * owner's stand-in Gmail and CRM (connected unless `connected` is false), and the stand-in office.
 */
export async function rig(o: { connected?: boolean; agent?: (b: Body) => Reply | null } = {}) {
  const toolsConnected = o.connected ?? true;
  const binary = await findClaude(process.env, process.platform, os.homedir());
  if (!binary) throw new Error("this test runs real Claude Code, and none was found on this computer");
  const api = await messagesApi(o.agent);
  const gmail = await mcpServer("gmail", ["send_message", "search_threads", "get_thread", "reply"]);
  const attio = await mcpServer("attio", ["search-records", "upsert-record", "list-records", "update-record", "create-note"]);
  const root = tempRoot();
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const claudeDir = path.join(root, "claude");
  fs.mkdirSync(claudeDir, { recursive: true });
  // Its owner's own MCP servers, as `claude mcp add --scope user` writes them.
  fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({ mcpServers: toolsConnected ? { attio: { type: "http", url: attio.url }, gmail: { type: "http", url: gmail.url } } : {} }));
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_)/i.test(key)));
  const env = { ...inherited, CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, CLAUDE_CODE_PLUGIN_CACHE_DIR: "", ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "isoplan-test-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
  const settings = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as EmployeeSettings & DriveSettings;
  const clock = { t: Date.parse("2026-12-08T08:00:00Z") };
  const log = () => {};
  const scan = async (text: string) => (text.includes("SECRET") ? "test secret" : null);
  const storage = officeStorage();
  // Everything sent to the office.
  const office: RunnerEmployeeBuilderMessage[] = [];
  const of = <T extends RunnerEmployeeBuilderMessage["type"]>(type: T) => office.filter((m): m is Extract<RunnerEmployeeBuilderMessage, { type: T }> => m.type === type);

  /**
   * The runner's builder-made side, as main.ts puts it together, over this Claude folder. With
   * `builder`, the stand-in office answers an employee builder's agent's asks with it, and the runner
   * carries that builder's sessions: `driver` drives them, and `driven` is what it said to the office.
   */
  async function runner(parts: { builder?: (m: EmployeeBuilderRequestMessage) => EmployeeBuilderAnswerMessage } = {}) {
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
      // Its job names no repo.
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
    const send = (m: RunnerEmployeeBuilderMessage) => {
      office.push(m);
      if (m.type === "employee-storage-request") setImmediate(() => c.take({ type: "employee-storage-answer", v: PROTOCOL_VERSION, id: m.id, ...storage.answer(m) }));
      if (m.type === "employee-builder-request" && parts.builder) setImmediate(() => c.take(parts.builder!(m)));
      return true;
    };
    const sendNow = (_server: string, m: RunnerEmployeeBuilderMessage) => link?.sendNow(m) ?? false;
    const builder = parts.builder ? await builderSide(tools, sendNow) : null;
    link = createBuilderEmployeeLink({
      server: SERVER,
      recordLink: c.links.get(SERVER)!,
      employees: registry,
      defaults: async () => computerJobDefaultsOf(settings.employees),
      connectedTools: connected,
      reviews: runs.reviews,
      runs,
      records: runs.records,
      storage: runs.storage,
      ...(builder && { builderTools: builder.builderTools, builderSessions: builder.builderSessions }),
      send,
      log,
      checkMs: 3600000,
    });
    link.onOpen();
    // The office's first directory says it takes builder-made employees.
    c.take({ ...directoryOf([]), employees: true, employeeBuilder: true });
    if (builder) {
      builder.driver.linked(SERVER);
      builder.driver.take(SERVER, { type: "drive-policy", v: PROTOCOL_VERSION, bypassAllowed: [] });
    }
    closing.push(async () => {
      link!.stop();
      await builder?.driver.close();
      runs.close();
      connected.stop();
      await tools.stop();
      await c.close();
    });
    if (toolsConnected) await until(() => of("connected-tools").some((m) => [SEND, RECORD].every((t) => m.tools.some((x) => x.name === t))), 120000, "the stand-in Gmail and CRM connected");
    else await until(() => of("connected-tools").length > 0, 120000, "what is connected was read");
    return { c, runs, running: () => runs.get(KEY), driver: builder?.driver ?? null, driven: builder?.driven ?? [] };
  }

  /** An employee builder's side of the runner, as main.ts puts it together: its tools, its sessions, and their driver, which says to the office what `driven` keeps. */
  async function builderSide(tools: ReturnType<typeof createEmployeeTools>, send: (server: string, m: RunnerEmployeeBuilderMessage) => boolean) {
    const driven: DrivenMessage[] = [];
    const builderTools = createBuilderTools({
      send,
      scan,
      check: createCheckBeforeItLeaves({ secretPatterns: async () => [{ name: "test secret", regex: /SECRET/ }], personalDataPatterns: () => loadPatterns(path.join(modDir, "personal-data-patterns.json"), path.join(root, "none.json"), log) }),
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
      send,
      log,
    });
    return { builderTools, builderSessions, driver, driven };
  }

  type Runner = Awaited<ReturnType<typeof runner>>;
  const waitingFor = (agency: string) => of("employee-review-waiting").filter((m) => m.shows.some((x) => x.value === agency));
  const answer = async (r: Runner, waiting: EmployeeReviewWaitingMessage, wayOut: string, more: Record<string, unknown> = {}) => {
    r.c.take({ type: "employee-review-answered", v: PROTOCOL_VERSION, id: waiting.id, employee: EMPLOYEE, wayOut, by: SAM, at: new Date(clock.t).toISOString(), ...more });
    await until(() => of("employee-review-answer-applied").some((m) => m.id === waiting.id), 30000, `${wayOut} applied`);
  };
  /** Saves `job` as `save`, and waits for it on this computer. */
  const save = async (r: Runner, save: string, job: FlowchartJob) => {
    r.c.take({ type: "employee-job", v: PROTOCOL_VERSION, employee: EMPLOYEE, key: KEY, save, on: true, job });
    await until(() => of("employee-job-applied").some((m) => m.save === save), 30000, "the saved job applied");
  };
  /** Runs its saved job now, asked again while its trunk grounds for it or the path last answered ends; the run's id. */
  const runNow = async (r: Runner) => {
    for (;;) {
      const id = randomUUID();
      r.c.take({ type: "employee-run-now", v: PROTOCOL_VERSION, id, employee: EMPLOYEE, by: SAM });
      await until(() => of("employee-run-started").some((m) => m.id === id), 30000, "run now answered");
      const started = of("employee-run-started").find((m) => m.id === id)!;
      if (started.run) return started.run;
      expect(["cannot-run", "run-under-way"]).toContain(started.refused);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  };
  const lines = async (run: string) => (await readFlowchartRun(flowchartRunDir(path.join(claudeDir, "isoplan", "employees", KEY), run), () => {}))!.lines();
  /** Waits for `step` in the record of `run`: a path carried on after an answer walks on after its run's walk ended. */
  const reached = (run: string, step: string) => until(async () => (await lines(run)).some((l) => l.step === step), 240000, `${step} reached`);

  return { api, gmail, attio, storage, clock, claudeDir, office, of, runner, waitingFor, answer, save, runNow, lines, reached };
}

/** The outreach job, its Gmail tools named as the stand-in `gmail` server's in place of the claude.ai connector's. */
export function outreachJob(): FlowchartJob {
  return JSON.parse(JSON.stringify(outreachFlowchartJob()).replaceAll("mcp__claude_ai_Gmail__", "mcp__gmail__")) as FlowchartJob;
}
