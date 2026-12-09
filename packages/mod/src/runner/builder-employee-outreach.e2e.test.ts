// The outreach job (the protocol's outreachFlowchartJob) end to end with real Claude Code
// (isoplan-app#452), in the rig builder-employee-run.e2e.test.ts runs builder-made employees in: a
// stand-in Messages API (ANTHROPIC_BASE_URL, a dummy key, an empty Claude folder, nonessential
// traffic off, this session's own Claude Code and Anthropic variables stripped), and a stand-in
// office over this computer's record link (expert-stack-fixture.ts) that keeps the employee's
// storage: values by key, and what each step learned by its id with its revision. Its owner's Gmail
// and CRM are stand-in MCP servers of their own, `gmail` and `attio`: a claude.ai connector loads only
// with a claude.ai login (isoplan-app#413), which the rig never uses, so the job's Gmail tools are
// named as the `gmail` server's (outreachJob). A real
// run: a correction at its review changes what the writing step learned, and the email written again
// shows it; what it learned survives a changed job and an earlier save brought back. A trial run
// sends nothing: the stand-ins record no send or change, the office is only read, and its record
// shows what each step that only shows would have done. No process is started for the tools, so
// none could open a window.

import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { DataLayerMessageSchema, outreachFlowchartJob, PROTOCOL_VERSION, whatAStepDoesInATrialRun, type EmployeeReviewWaitingMessage, type EmployeeStorageAnswerMessage, type EmployeeStorageRequestMessage, type FlowchartJob, type FlowchartValue, type RunRecordStep, type WhatAStepLearned } from "@isoplan/protocol";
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
import { flowchartRunDir, readFlowchartRun } from "./flowchart-run-state.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 480000 });

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const KEY = "outreach";
const EMPLOYEE = "6e5d4c3b-2a1f-4e0d-9c8b-7a6f5e4d3c2b";
const SAVES = ["1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f", "3d4e5f6a-7b8c-4d9e-8f1a-2b3c4d5e6f7a"];
const TRIAL = "4e5f6a7b-8c9d-4e0f-9a1b-3c4d5e6f7a8b";
const SEND = "mcp__gmail__send_message";
const RECORD = "mcp__attio__upsert-record";
/** What each place's search finds, by the place reached before it: one agency, and the next place. */
const PLACES: Record<string, { agency: string; place: string; person: string }> = {
  "": { agency: "harbour-pine.example", place: "Leeds", person: "Ana Pine" },
  Leeds: { agency: "kestrel-web.example", place: "Sheffield", person: "Ben Kestrel" },
  Sheffield: { agency: "fenwick-digital.example", place: "York", person: "Cara Fenwick" },
};
const CORRECTION = "Too stiff. Open with what caught our eye, and use their first name.";
/** What the writing step learns from CORRECTION. */
const LEARNED: WhatAStepLearned = { rules: ["Open with what caught our eye, and greet them by first name."], examples: ["Hi Ana, I saw your harbour-side office on your site."] };

type Block = { type: string; text?: string; name?: string; content?: unknown };
type Body = { model: string; stream?: boolean; tools?: { name: string }[]; messages: { role: string; content: string | Block[] }[] };
const textOf = (content: Body["messages"][number]["content"]) => (typeof content === "string" ? content : content.flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n"));
const all = (b: Body) => b.messages.map((m) => textOf(m.content)).join("\n");
const toolResults = (b: Body) => b.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content.filter((c) => c.type === "tool_result")));
const stepOf = (b: Body) => /A step of today's run of your job: "([^"]+)"/.exec(all(b))?.[1] ?? null;
const valueIn = (said: string, name: string) => JSON.parse(new RegExp(`- ${name}: (".*")`).exec(said)?.[1] ?? "null") as string | null;
/** The rules an AI step's prompt says it learned, as its prompt lists them. */
const learnedRulesIn = (said: string) => /What it learned from its owner's corrections\. Rules:\n\n([\s\S]*?)\n\nExamples:/.exec(said)?.[1] ?? null;

type Reply = { text: string } | { tool: string; input: Record<string, unknown> };

/** A stand-in Messages API: every request kept; each answered by its step and whether it has a tool result yet. `asking` gives each process's first request of a step. */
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
const went = (lines: RunRecordStep[]) => lines.map((l) => `${l.step}${l.of ? `[${l.of.map((x) => x.n).join(".")}]` : ""}→${l.wayOut ?? (l.waits ? "waits" : "ends")}`);

/** The rig, set up once a test: real Claude Code with a Claude folder of its own, the stand-in API, its owner's stand-in Gmail and CRM, and the stand-in office. */
async function rig() {
  const binary = await findClaude(process.env, process.platform, os.homedir());
  if (!binary) throw new Error("this test runs real Claude Code, and none was found on this computer");
  const api = await messagesApi();
  const gmail = await mcpServer("gmail", ["send_message", "search_threads", "get_thread", "reply"]);
  const attio = await mcpServer("attio", ["search-records", "upsert-record", "list-records", "update-record", "create-note"]);
  const root = tempRoot();
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const claudeDir = path.join(root, "claude");
  fs.mkdirSync(claudeDir, { recursive: true });
  // Its owner's own MCP servers, as `claude mcp add --scope user` writes them.
  fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({ mcpServers: { attio: { type: "http", url: attio.url }, gmail: { type: "http", url: gmail.url } } }));
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_)/i.test(key)));
  const env = { ...inherited, CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, CLAUDE_CODE_PLUGIN_CACHE_DIR: "", ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "isoplan-test-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
  const settings = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as EmployeeSettings;
  const clock = { t: Date.parse("2026-12-08T08:00:00Z") };
  const log = () => {};
  const scan = async (text: string) => (text.includes("SECRET") ? "test secret" : null);
  const storage = officeStorage();
  // Everything sent to the office.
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
      return true;
    };
    link = createBuilderEmployeeLink({ server: SERVER, recordLink: c.links.get(SERVER)!, employees: registry, defaults: async () => computerJobDefaultsOf(settings.employees), connectedTools: connected, reviews: runs.reviews, runs, records: runs.records, storage: runs.storage, send, log, checkMs: 3600000 });
    link.onOpen();
    // The office's first directory says it takes builder-made employees.
    c.take({ ...directoryOf([]), employees: true, employeeBuilder: true });
    closing.push(async () => {
      link!.stop();
      runs.close();
      connected.stop();
      await tools.stop();
      await c.close();
    });
    await until(() => of("connected-tools").some((m) => [SEND, RECORD].every((t) => m.tools.some((x) => x.name === t))), 120000, "the stand-in Gmail and CRM connected");
    return { c, runs, running: () => runs.get(KEY) };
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

  return { api, gmail, attio, storage, claudeDir, office, of, runner, waitingFor, answer, save, runNow, lines, reached };
}

/** The outreach job, its Gmail tools named as the stand-in `gmail` server's in place of the claude.ai connector's. */
function outreachJob(): FlowchartJob {
  return JSON.parse(JSON.stringify(outreachFlowchartJob()).replaceAll("mcp__claude_ai_Gmail__", "mcp__gmail__")) as FlowchartJob;
}

/** The outreach job with what its writing step is told changed, as its owner might change it on the builder page. */
function changedJob(job: FlowchartJob): FlowchartJob {
  return { ...job, steps: job.steps.map((s) => (s.id === "write-the-email" && s.kind === "ai" ? { ...s, brief: `${s.brief} Keep it under 120 words.` } : s)) };
}

test("the outreach job with real Claude Code: a correction at its review changes what its writing step learned, kept on the office under that step, and the email written again in the same run shows it, then is sent from Gmail and recorded in the CRM; what the step learned is given to it again after a changed job and after an earlier save brought back", async () => {
  const { api, gmail, attio, storage, office, of, runner, waitingFor, answer, save, runNow, lines, reached } = await rig();
  // The template it used last, from runs before these. With none kept, "Which template went last?"
  // leaves its one-of unset and "Write the email" fails on an unset input, so a first run writes no email.
  storage.values.set("last-template", "C");
  const r = await runner();
  const job = outreachJob();
  await save(r, SAVES[0]!, job);

  // Its first email waits at the review, written as nothing learned says.
  const first = await runNow(r);
  await until(() => waitingFor("harbour-pine.example").length === 1, 240000, "the first email waits");
  const shown = (m: EmployeeReviewWaitingMessage, variable: string) => m.shows.find((x) => x.variable === variable)?.value;
  expect(shown(waitingFor("harbour-pine.example")[0]!, "email")).toBe("Dear Ana Pine, we build websites.");
  expect(learnedRulesIn(all(api.asking("Write the email")[0]!))).toBe("none");

  // Rejected with a correction: the feedback step rewrites what the writing step learned, and the email is written again.
  await answer(r, waitingFor("harbour-pine.example")[0]!, "reject", { correction: CORRECTION });
  await until(() => waitingFor("harbour-pine.example").length === 2, 240000, "the email written again waits");
  expect(storage.learned.get("write-the-email")).toEqual({ learned: LEARNED, revision: 1 });
  const learning = api.asking("Learn from the correction")[0]!;
  expect(all(learning)).toContain(CORRECTION);
  expect(all(learning)).toContain(`- Email: ${JSON.stringify("Dear Ana Pine, we build websites.")}`);
  const again = waitingFor("harbour-pine.example")[1]!;
  expect(shown(again, "email")).toBe("Hi Ana, I saw your harbour-side office on your site.");
  expect(learnedRulesIn(all(api.asking("Write the email")[1]!))).toBe(`- ${LEARNED.rules[0]}`);
  // Its template moved on from the one the email written before the correction used.
  expect(storage.values.get("last-template")).toBe("B");

  // Approved as written: sent from Gmail, recorded in the CRM, and nothing more learned.
  await answer(r, again, "approve");
  await reached(first, "approved-as-written");
  expect(gmail.calls).toEqual([{ tool: "send_message", input: { to: "hello@harbour-pine.example", subject: "A question about your site", body: "Hi Ana, I saw your harbour-side office on your site." } }]);
  expect(attio.calls).toEqual([{ tool: "upsert-record", input: { object: "companies", matching_attribute: "domains", values: { domains: "harbour-pine.example", stage: "Contacted" } } }]);
  expect(went((await lines(first)).filter((l) => !l.of || l.of[0]!.n === 0).filter((l) => ["review-the-email", "learn-from-the-correction", "write-the-email", "send-it-from-gmail", "record-it-in-attio", "approved-as-written"].includes(l.step)))).toEqual([
    "write-the-email[0]→next", "review-the-email[0]→waits",
    "review-the-email[0]→reject", "learn-from-the-correction[0]→next", "write-the-email[0]→next", "review-the-email[0]→waits",
    "review-the-email[0]→approve", "send-it-from-gmail[0]→next", "record-it-in-attio[0]→next", "approved-as-written[0]→true",
  ]);
  expect(storage.values.get("place-reached")).toBe("Leeds");
  expect(storage.values.get("draft-waiting:harbour-pine.example")).toBe("waiting");

  // A changed job: its writing step is still given what it learned.
  await save(r, SAVES[1]!, changedJob(job));
  const second = await runNow(r);
  await until(() => waitingFor("kestrel-web.example").length === 1, 240000, "the changed job's email waits");
  const changed = all(api.asking("Write the email").at(-1)!);
  expect(changed).toContain("Keep it under 120 words.");
  expect(learnedRulesIn(changed)).toBe(`- ${LEARNED.rules[0]}`);
  expect(shown(waitingFor("kestrel-web.example")[0]!, "email")).toBe("Hi Ben, I saw your harbour-side office on your site.");
  await answer(r, waitingFor("kestrel-web.example")[0]!, "skip");
  await reached(second, "set-aside-skipped");

  // The first save brought back, as a save of its own: still given it.
  await save(r, SAVES[2]!, job);
  await runNow(r);
  await until(() => waitingFor("fenwick-digital.example").length === 1, 240000, "the earlier save's email waits");
  const broughtBack = all(api.asking("Write the email").at(-1)!);
  expect(broughtBack).not.toContain("Keep it under 120 words.");
  expect(learnedRulesIn(broughtBack)).toBe(`- ${LEARNED.rules[0]}`);
  expect(shown(waitingFor("fenwick-digital.example")[0]!, "email")).toBe("Hi Cara, I saw your harbour-side office on your site.");
  // Learned once, never set again since; nothing of it is in the job file on this computer.
  expect(storage.learned.get("write-the-email")).toEqual({ learned: LEARNED, revision: 1 });
  expect(of("employee-storage-request").filter((m) => m.learnedBy !== undefined && m.op === "set")).toHaveLength(1);
  expect(gmail.calls).toHaveLength(1);
  for (const m of office) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});

test("a trial run of the outreach job with real Claude Code sends nothing: its stand-in Gmail and CRM record no call, the office's storage is only read, each get as a trial run's, and its record shows what each step that only shows would have sent; its gets read what is kept for real", async () => {
  const { api, gmail, attio, storage, of, runner, waitingFor, answer } = await rig();
  storage.values.set("place-reached", "Leeds");
  storage.values.set("last-template", "C");
  const before = new Map(storage.values);
  const r = await runner();
  const job = outreachJob();

  // As the office fills it: steps whose tools only read do it, the ones that send or change only show.
  const tools = of("connected-tools").at(-1)!.tools;
  const stepsInTrialRun = Object.fromEntries(job.steps.flatMap((x) => (x.kind === "ai" || x.kind === "tool" ? [[x.id, whatAStepDoesInATrialRun(x, tools)] as const] : [])));
  expect(Object.entries(stepsInTrialRun).filter(([, does]) => does === "only-show").map(([id]) => id)).toEqual(["send-it-from-gmail", "record-it-in-attio", "mark-it-lost", "mark-it-replied", "put-it-on-hold", "send-the-follow-up", "record-the-follow-up", "mark-it-no-reply"]);

  // Tried before any save.
  r.c.take({ type: "employee-trial-run", v: PROTOCOL_VERSION, id: TRIAL, employee: EMPLOYEE, key: KEY, by: SAM, job, stepsInTrialRun, firstOfEachList: 2 });
  await until(() => waitingFor("kestrel-web.example").length === 1, 240000, "the email waits");
  expect(waitingFor("kestrel-web.example")[0]).toMatchObject({ run: TRIAL, trial: true });
  const pieces = () => [...new Map(of("employee-run-record").filter((m) => m.run === TRIAL).map((m) => [m.n, m])).values()].sort((a, b) => a.n - b.n);
  const lines = () => pieces().flatMap((m) => m.steps);
  await answer(r, waitingFor("kestrel-web.example")[0]!, "approve");
  await until(() => lines().some((l) => l.step === "approved-as-written"), 240000, "the approved email's path ended");

  // Nothing sent or changed: no call on the stand-ins, and no model asked to use their tools.
  expect(gmail.calls).toEqual([]);
  expect(attio.calls).toEqual([]);
  expect(api.asking("Send it from Gmail")).toEqual([]);
  expect(api.asking("Record it in the CRM")).toEqual([]);
  // The office's storage was only read: each get by key as a trial run's, what each AI step learned for real.
  const requests = of("employee-storage-request");
  expect(requests.every((m) => m.op === "get")).toBe(true);
  expect(requests.filter((m) => m.key !== undefined).map((m) => [m.key, m.trial])).toEqual([["place-reached", true], ["set-aside:kestrel-web.example", true], ["draft-waiting:kestrel-web.example", true], ["last-template", true]]);
  expect(requests.filter((m) => m.learnedBy !== undefined).every((m) => m.trial === undefined)).toBe(true);
  expect(storage.values).toEqual(before);
  // What it read for real reached its steps.
  expect(valueIn(all(api.asking("Find agencies in the next place")[0]!), "Place reached")).toBe("Leeds");
  expect(valueIn(all(api.asking("Write the email")[0]!), "Last template used")).toBe("C");

  // Its record: each step that only shows, with what it would have sent.
  expect(lines().filter((l) => l.onlyShown).map((l) => [l.step, l.tookIn.map((x) => [x.name, x.value])])).toEqual([
    ["set-place-reached", [["Key", "place-reached"], ["Value", "Sheffield"]]],
    ["remember-the-template", [["Key", "last-template"], ["Value", "A"]]],
    ["set-draft-waiting", [["Key", "draft-waiting:kestrel-web.example"], ["Value", "waiting"], ["Kept for days", 3]]],
    ["send-it-from-gmail", [["to", "hello@kestrel-web.example"], ["subject", "A question about your site"], ["body", "Dear Ben Kestrel, we build websites."]]],
    ["record-it-in-attio", [["object", "companies"], ["matching_attribute", "domains"], ["values.domains", "kestrel-web.example"], ["values.stage", "Contacted"]]],
  ]);
  expect(pieces().every((p) => p.trial === true && p.save === undefined)).toBe(true);
  for (const m of of("employee-run-record")) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});
