// A probe, not a test of the plugin (isoplan-app#428): does a fork of an employee's trunk return
// values checked against a JSON Schema (`--json-schema`), with the plugin's own flags, and what does
// the schema change in the request? Real Claude Code against a stand-in Messages API, as
// employee-run.e2e.test.ts runs it: a dummy key, an empty Claude folder, no window. The command lines
// are the plugin's own (employee-claude.ts), Isoplan's two tools served by the runner's own endpoint
// (employee-tools.ts), the conversation read by `converse` (expert-claude.ts) with a second listener
// keeping every event, since converse keeps only a result's text. Everything seen is written to
// PROBE_OUT as JSON. Throwaway: never merged. Made-up data only.

import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { claudeCommand, claudeVersion, findClaude } from "./claude-binary.js";
import { forkEnv } from "./claude.js";
import { allowedOf, ASK_EXPERT_TOOL, employeeDisallowed, employeeForkArgs, employeeToolsGiven, employeeTrunkArgs, LEAVE_DRAFT_TOOL, mcpConfigText, mcpToolTimeout, TOOLS_DIDNT_CONNECT, usesOf } from "./employee-claude.js";
import { createEmployeeTools } from "./employee-tools.js";
import { converse } from "./expert-claude.js";
import type { JobToolsHere } from "./job-tools-on-this-computer.js";

vi.setConfig({ testTimeout: 900000 });

const closing: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const OUT = process.env.PROBE_OUT ?? path.join(os.tmpdir(), "isoplan-probe-428-evidence.json");

type Block = { type: string; text?: string; name?: string; content?: unknown };
type Body = Record<string, unknown> & { model: string; stream?: boolean; tools?: { name: string }[]; system?: unknown; messages: { role: string; content: string | Block[] }[] };
const textOf = (content: Body["messages"][number]["content"]) => (typeof content === "string" ? content : content.flatMap((c) => (c.type === "text" && c.text ? [c.text] : [])).join("\n"));
const all = (b: Body) => b.messages.map((m) => textOf(m.content)).join("\n");
const toolResults = (b: Body) => b.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content.filter((c) => c.type === "tool_result")));

/** The schema of a made-up AI decision: one of three ways out, a reason, and an optional number. */
const SCHEMA = {
  type: "object",
  properties: { decision: { type: "string", enum: ["approve", "reject", "escalate"] }, reason: { type: "string" }, amount: { type: "number" } },
  required: ["decision", "reason"],
  additionalProperties: false,
};
const VALID = { decision: "approve", reason: "The invoice matches the order.", amount: 120.5 };
const INVALID = { decision: "maybe", amount: "a lot" };
const STRUCTURED = "StructuredOutput";

type Reply = { text: string } | { tool: string; input: Record<string, unknown> };
/** What the stand-in model says for each case, by how many tool results the request already holds. */
const SCRIPTS: Record<string, Reply[]> = {
  "PROBE-BASELINE": [{ text: "done" }],
  "PROBE-VALID": [{ tool: STRUCTURED, input: VALID }, { text: "done" }],
  "PROBE-GUARD": [{ tool: STRUCTURED, input: VALID }, { text: "done" }],
  "PROBE-INVALID-THEN-VALID": [{ tool: STRUCTURED, input: INVALID }, { tool: STRUCTURED, input: VALID }, { text: "done" }],
  "PROBE-ALWAYS-INVALID": [{ tool: STRUCTURED, input: INVALID }],
  "PROBE-NEVER": [{ text: "done" }],
  "PROBE-AFTER-MCP-TOOL": [{ tool: LEAVE_DRAFT_TOOL, input: { text: "Hello Ana, a question about your studio.", to: { address: "ana@studio.example" } } }, { tool: STRUCTURED, input: VALID }, { text: "done" }],
  // A fork of the trunk that was itself given the schema; listed before that trunk, whose words its requests also hold.
  "PROBE-SAME-SCHEMA-FORK": [{ tool: STRUCTURED, input: VALID }, { text: "done" }],
  "PROBE-TRUNK-WITH-SCHEMA": [{ text: "noted" }],
};

/** A stand-in Messages API: every request kept whole, with its beta header; each answered by its case's script. */
async function messagesApi() {
  const requests: { url: string; beta: string; case: string | null; body: Body }[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8").on("data", (piece: string) => (raw += piece));
    request.on("end", () => {
      if (!request.url?.startsWith("/v1/messages")) return void response.writeHead(404).end();
      if (request.url.startsWith("/v1/messages/count_tokens")) return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 1000 }));
      const b = JSON.parse(raw) as Body;
      const said = all(b);
      const name = Object.keys(SCRIPTS).find((k) => said.includes(k)) ?? null;
      requests.push({ url: request.url, beta: String(request.headers["anthropic-beta"] ?? ""), case: name, body: b });
      const script = name ? SCRIPTS[name]! : [{ text: said.includes("second turn") ? "grounded" : "ready" }];
      const reply = script[Math.min(toolResults(b).length, script.length - 1)]!;
      const usage = { input_tokens: 20000, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      const message = { id: `msg_${requests.length}`, type: "message", role: "assistant", model: b.model, content: [], stop_reason: null, stop_sequence: null, usage };
      const block = "tool" in reply ? { type: "tool_use", id: `toolu_${requests.length}`, name: reply.tool, input: reply.input } : { type: "text", text: reply.text };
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, of: (name: string) => requests.filter((r) => r.case === name) };
}

/** Every place `cache_control` sits in a request, as a path. */
function cacheControlAt(value: unknown, at = ""): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, v]) => (key === "cache_control" ? [`${at} ${JSON.stringify(v)}`] : cacheControlAt(v, `${at}${Array.isArray(value) ? `[${key}]` : `.${key}`}`)));
}

test("probe #428: --json-schema on a fork of an employee's trunk, with the plugin's flags", async () => {
  const binary = await findClaude(process.env, process.platform, os.homedir());
  if (!binary) throw new Error("this probe runs real Claude Code, and none was found on this computer");
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const home = path.join(root, "home");
  const read = path.join(root, "read");
  for (const dir of [claudeDir, home, read, path.join(root, "mcp")]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(read, "job.md"), "A made-up job: decide whether an invoice is approved.\n");
  const api = await messagesApi();
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_)/i.test(key)));
  // The environment of employee.ts's runClaude, and the rig's stand-in API and empty Claude folder.
  const env = { ...forkEnv(inherited), CLAUDE_CONFIG_DIR: claudeDir, USERPROFILE: home, HOME: home, CLAUDE_CODE_PLUGIN_CACHE_DIR: "", ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "isoplan-test-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", MCP_TOOL_TIMEOUT: mcpToolTimeout(1), MCP_CONNECTION_NONBLOCKING: "false" };

  // A job with a short list of built-ins and no tools of its owner's, as this computer would have it.
  const job = { tools: ["Read", "Grep", "Glob"] };
  const here: JobToolsHere = { builtIns: ["Read", "Grep", "Glob"], servers: {}, mcpTools: [], skills: [] };
  const given = employeeToolsGiven(job, [here], { otherConnectors: [], pluginDirs: [] });
  const isoplan = [ASK_EXPERT_TOOL, LEAVE_DRAFT_TOOL];
  const allowed = [...isoplan, ...allowedOf(here)];
  const pluginOnlyUse = [...isoplan, ...usesOf(here)];
  const tools = createEmployeeTools({ log: () => {} });
  await tools.start();
  closing.push(() => tools.stop());

  const children = new Set<ChildProcessWithoutNullStreams>();
  closing.push(async () => children.forEach((c) => c.kill()));
  const drafts: unknown[] = [];
  /** One process to the end of its conversation: what converse made of it, and every event it printed. */
  const run = async (args: (mcpConfig: string) => string[], first: string, o: { onlyUse?: string[]; rest?: string[] } = {}) => {
    const opened = tools.open("made-up-employee", [], { askExpert: async () => "No expert here.", leaveDraft: async (input) => (drafts.push(input), `Left draft ${drafts.length} of 10.`) });
    const config = path.join(root, "mcp", `${randomUUID()}.json`);
    fs.writeFileSync(config, mcpConfigText(opened.url, opened.token, given.servers));
    const argv = args(config);
    const [cmd, ...pre] = claudeCommand(binary);
    const child = nodeSpawn(cmd!, [...pre, ...argv], { cwd: read, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    children.add(child);
    const events: Record<string, any>[] = [];
    let buffer = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (piece: string) => {
      buffer += piece;
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        try {
          events.push(JSON.parse(buffer.slice(0, nl)));
        } catch {
          // Not an event.
        }
        buffer = buffer.slice(nl + 1);
      }
    });
    child.stderr.setEncoding("utf8").on("data", (piece: string) => (stderr += piece));
    const exited = new Promise<number | null>((resolve) => child.on("close", (code) => (children.delete(child), opened.close(), resolve(code))));
    const rest = [...(o.rest ?? [])];
    const conversation = await converse(child, first, () => rest.shift() ?? null, 180000, { root: read, disallowed: employeeDisallowed(job), requireAtInit: [{ tools: isoplan, words: TOOLS_DIDNT_CONNECT }], ...(o.onlyUse && { onlyUse: o.onlyUse }) });
    const exit = await Promise.race([exited, new Promise<string>((r) => setTimeout(() => r("still running after 10 s"), 10000))]);
    const init = events.find((e) => e.type === "system" && e.subtype === "init");
    return {
      argv: argv.map((a) => (a === config ? "<its MCP config>" : a)),
      converse: { ok: conversation.ok, failure: conversation.failure ?? null, turns: conversation.turns.map((t) => t.text) },
      exit,
      stderr: stderr.slice(-2000),
      init: init ? { tools: init.tools, mcp_servers: init.mcp_servers, permissionMode: init.permissionMode } : null,
      // Each assistant and user message's blocks, in order, and every result event whole.
      stream: events.filter((e) => e.type === "assistant" || e.type === "user").map((e) => ({ type: e.type, content: e.message?.content })),
      results: events.filter((e) => e.type === "result"),
    };
  };

  const version = await claudeVersion(binary, env);
  const t = { given, allowed, mcpConfig: "" };
  const withConfig = (make: (tt: typeof t) => string[], more: string[] = []) => (mcpConfig: string) => [...make({ ...t, mcpConfig }), ...more];

  // The trunk, grounded in two turns, and the uuid of its last entry, as the runner records it.
  const trunk = randomUUID();
  const grounding = await run(withConfig((tt) => employeeTrunkArgs(trunk, "sonnet", tt)), "This message is from the probe: the trunk's first turn. Reply with only the word: ready", { rest: ["This message is from the probe: the trunk's second turn. Reply with only the word: grounded"] });
  expect(grounding.converse.failure).toBeNull();
  const projects = path.join(claudeDir, "projects");
  const transcriptOf = (id: string) => fs.readdirSync(projects).map((d) => path.join(projects, d, `${id}.jsonl`)).find((f) => fs.existsSync(f))!;
  const lastEntry = (file: string) => fs.readFileSync(file, "utf8").split("\n").flatMap((l) => { try { return [JSON.parse(l) as { type?: string; uuid?: string }]; } catch { return []; } }).filter((e) => (e.type === "user" || e.type === "assistant") && typeof e.uuid === "string").at(-1)!.uuid!;
  const at = lastEntry(transcriptOf(trunk));

  const fork = (more: string[] = []) => withConfig((tt) => employeeForkArgs(trunk, "sonnet", at, tt), more);
  const schema = ["--json-schema", JSON.stringify(SCHEMA)];
  const question = (name: string) => `${name}: this message is from the probe. Decide the made-up invoice and return your values.`;
  const withStructured = [...pluginOnlyUse, STRUCTURED];

  const cases: Record<string, Awaited<ReturnType<typeof run>>> = {};
  // A fork as the plugin starts one today: no schema.
  cases["PROBE-BASELINE"] = await run(fork(), question("PROBE-BASELINE"), { onlyUse: pluginOnlyUse });
  // The same fork with a schema; converse told StructuredOutput may be used.
  cases["PROBE-VALID"] = await run(fork(schema), question("PROBE-VALID"), { onlyUse: withStructured });
  // The same, with converse's guard as the plugin sets it today.
  cases["PROBE-GUARD"] = await run(fork(schema), question("PROBE-GUARD"), { onlyUse: pluginOnlyUse });
  cases["PROBE-INVALID-THEN-VALID"] = await run(fork(schema), question("PROBE-INVALID-THEN-VALID"), { onlyUse: withStructured });
  cases["PROBE-ALWAYS-INVALID"] = await run(fork(schema), question("PROBE-ALWAYS-INVALID"), { onlyUse: withStructured });
  cases["PROBE-NEVER"] = await run(fork(schema), question("PROBE-NEVER"), { onlyUse: withStructured });
  cases["PROBE-AFTER-MCP-TOOL"] = await run(fork(schema), question("PROBE-AFTER-MCP-TOOL"), { onlyUse: withStructured });

  // A second trunk, itself given the schema, as every process of one job is given the same tools, and a fork of it with the same schema.
  const trunkS = randomUUID();
  const groundingS = await run(withConfig((tt) => employeeTrunkArgs(trunkS, "sonnet", tt), schema), "PROBE-TRUNK-WITH-SCHEMA: this message is from the probe, the trunk's first turn. Reply with only the word: noted", { rest: ["This message is from the probe: the trunk's second turn. Reply with only the word: noted"] });
  const atS = lastEntry(transcriptOf(trunkS));
  cases["PROBE-SAME-SCHEMA-FORK"] = await run(withConfig((tt) => employeeForkArgs(trunkS, "sonnet", atS, tt), schema), question("PROBE-SAME-SCHEMA-FORK"), { onlyUse: withStructured });
  const lastTrunkS = api.of("PROBE-TRUNK-WITH-SCHEMA").at(-1)!.body;
  const forkS = api.of("PROBE-SAME-SCHEMA-FORK")[0]!.body;
  // A request's part without the cache breakpoint, which Claude Code puts on its last message.
  const plain = (v: unknown) => JSON.stringify(v, (key, value) => (key === "cache_control" ? undefined : value));
  const sameSchemaOnTrunk = {
    trunkConverse: groundingS.converse,
    trunkStream: groundingS.stream,
    trunkResults: groundingS.results.map((r) => ({ subtype: r.subtype, is_error: r.is_error, num_turns: r.num_turns, result: r.result, structured_output: r.structured_output ?? null })),
    toolsSameTrunkAndFork: JSON.stringify(lastTrunkS.tools) === JSON.stringify(forkS.tools),
    systemSameTrunkAndFork: JSON.stringify(lastTrunkS.system) === JSON.stringify(forkS.system),
    forkStartsWithTheTrunksMessages: plain(forkS.messages.slice(0, lastTrunkS.messages.length)) === plain(lastTrunkS.messages),
    forkMessages: forkS.messages,
    cacheControl: { trunk: cacheControlAt(lastTrunkS), fork: cacheControlAt(forkS) },
  };

  // The request with and without the schema, part by part.
  const lastGrounding = api.requests.filter((r) => r.case === null).at(-1)!.body;
  const base = api.of("PROBE-BASELINE")[0]!;
  const withSchema = api.of("PROBE-VALID")[0]!;
  const names = (b: Body) => (b.tools ?? []).map((x) => x.name);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const except = (b: Body, keys: string[]) => Object.fromEntries(Object.entries(b).filter(([k]) => !keys.includes(k)));
  const compared = {
    toolNames: { grounding: names(lastGrounding), baseline: names(base.body), schema: names(withSchema.body) },
    toolsSameGroundingAndBaseline: same(lastGrounding.tools, base.body.tools),
    toolsSameBaselineAndSchema: same(base.body.tools, withSchema.body.tools),
    toolsSameBaselineAndSchemaWithoutStructuredOutput: same(base.body.tools, (withSchema.body.tools ?? []).filter((x) => x.name !== STRUCTURED)),
    structuredOutputTool: (withSchema.body.tools ?? []).find((x) => x.name === STRUCTURED) ?? null,
    structuredOutputIndex: names(withSchema.body).indexOf(STRUCTURED),
    systemSameGroundingAndBaseline: same(lastGrounding.system, base.body.system),
    systemSameBaselineAndSchema: same(base.body.system, withSchema.body.system),
    baselineForkStartsWithTheTrunksMessages: plain(base.body.messages.slice(0, lastGrounding.messages.length)) === plain(lastGrounding.messages),
    earlierMessagesSameBaselineAndSchema: same(base.body.messages.slice(0, -1), withSchema.body.messages.slice(0, -1)),
    messageCounts: { grounding: lastGrounding.messages.length, baseline: base.body.messages.length, schema: withSchema.body.messages.length },
    otherKeysBaseline: except(base.body, ["tools", "system", "messages"]),
    otherKeysSchema: except(withSchema.body, ["tools", "system", "messages"]),
    beta: { baseline: base.beta, schema: withSchema.beta },
    url: { baseline: base.url, schema: withSchema.url },
    cacheControl: { grounding: cacheControlAt(lastGrounding), baseline: cacheControlAt(base.body), schema: cacheControlAt(withSchema.body) },
  };

  fs.writeFileSync(OUT, JSON.stringify({ version, binary: path.basename(binary), at, schema: SCHEMA, grounding, cases, compared, sameSchemaOnTrunk, drafts, requests: api.requests }, null, 2));
  expect(version).not.toBeNull();

  // What the probe found on Claude Code 2.1.336, so a run on another version says what changed.
  const result = (name: string) => cases[name]!.results.at(-1)!;
  // 1. On a fork: the values come back once, on the result event.
  expect(result("PROBE-VALID")).toMatchObject({ subtype: "success", is_error: false, structured_output: VALID });
  expect(result("PROBE-INVALID-THEN-VALID")).toMatchObject({ subtype: "success", is_error: false, structured_output: VALID });
  expect(result("PROBE-AFTER-MCP-TOOL")).toMatchObject({ subtype: "success", is_error: false, structured_output: VALID });
  expect(drafts).toHaveLength(1);
  expect(result("PROBE-ALWAYS-INVALID")).toMatchObject({ subtype: "error_max_structured_output_retries", is_error: true });
  expect(api.of("PROBE-ALWAYS-INVALID")).toHaveLength(5);
  // A model that never calls it is told once to, and the run still ends `success`, with no values.
  expect(api.of("PROBE-NEVER")).toHaveLength(2);
  expect(result("PROBE-NEVER")).toMatchObject({ subtype: "success", is_error: false, result: "done" });
  expect(result("PROBE-NEVER").structured_output).toBeUndefined();
  // 2. With the plugin's flags: offered without being named in --tools or --allowedTools, and not denied under dontAsk.
  expect(cases["PROBE-BASELINE"]!.init!.tools).not.toContain(STRUCTURED);
  expect(cases["PROBE-VALID"]!.init!.tools).toContain(STRUCTURED);
  expect(cases["PROBE-VALID"]!.argv.join(" ")).not.toMatch(/--(tools|allowedTools) \S*StructuredOutput/);
  expect(result("PROBE-VALID").permission_denials).toEqual([]);
  // converse's guard, as the plugin sets it today, ends the run.
  expect(cases["PROBE-GUARD"]!.converse.failure?.detail).toBe("it used StructuredOutput, which it may not use here");
  // 3. The request: only `tools` differs, by the one tool; the breakpoints sit where they did.
  expect(compared).toMatchObject({ toolsSameGroundingAndBaseline: true, toolsSameBaselineAndSchema: false, toolsSameBaselineAndSchemaWithoutStructuredOutput: true, systemSameBaselineAndSchema: true, earlierMessagesSameBaselineAndSchema: true });
  expect(compared.cacheControl.schema).toEqual(compared.cacheControl.baseline);
  expect(compared.cacheControl.schema.some((at) => at.startsWith(".tools"))).toBe(false);
  // A trunk given the same schema sends the same tools as its fork, and each of its turns is told to call StructuredOutput.
  expect(sameSchemaOnTrunk).toMatchObject({ toolsSameTrunkAndFork: true, systemSameTrunkAndFork: true });
  expect(JSON.stringify(sameSchemaOnTrunk.trunkStream)).toContain("[structured-output-enforce]");
});
