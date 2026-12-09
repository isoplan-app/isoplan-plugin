// The tools connected on this computer (connected-tools-here.ts), read from a stand-in `claude` that
// answers the control protocol as Claude Code does and logs its command line and every line it is sent.

import fs from "node:fs";
import path from "node:path";
import { JOB_BUILT_IN_TOOLS } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { createConnectedToolsHere, type ClaudeCommand, type ClaudeMcpServer } from "./connected-tools-here.js";
import { until } from "./employee-fixture.js";
import { UNREADABLE } from "./scan.js";

vi.setConfig({ testTimeout: 60000 });

const closing: (() => void)[] = [];
afterEach(() => {
  for (const c of closing.splice(0)) c();
});

// Answers `initialize` with FAKE_ANSWERS's commands and `mcp_status` with its servers, the first
// `pendingFor` times with each server `pending`.
const FAKE_CLAUDE = `
const fs = require("node:fs");
const log = (x) => fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(x) + "\\n");
log({ argv: process.argv.slice(2), cwd: process.cwd(), nonblocking: process.env.MCP_CONNECTION_NONBLOCKING });
const answers = JSON.parse(fs.readFileSync(process.env.FAKE_ANSWERS, "utf8"));
let statuses = 0, buf = "";
const out = (x) => process.stdout.write(JSON.stringify(x) + "\\n");
process.stdin.setEncoding("utf8").on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    log({ sent: m });
    if (m.type !== "control_request") continue;
    const pending = m.request.subtype === "mcp_status" && statuses++ < (answers.pendingFor || 0);
    const response = m.request.subtype === "initialize" ? { commands: answers.commands } : { mcpServers: answers.servers.map((s) => (pending ? { name: s.name, status: "pending" } : s)) };
    out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response } });
  }
});
setInterval(() => {}, 1000);
`;

const CRM: ClaudeMcpServer = { name: "crm", status: "connected", tools: [{ name: "search_records", annotations: { readOnly: true } }, { name: "log_email" }] };
const GMAIL: ClaudeMcpServer = { name: "claude.ai Gmail", status: "connected", tools: [{ name: "send_message" }] };
const COMMANDS: ClaudeCommand[] = [{ name: "outreach" }, { name: "isoplan:take" }, { name: "dataviz", builtin: true }, { name: "clear", builtin: true }, { name: "Shouty" }];

function setUp(o: { commands?: ClaudeCommand[]; servers?: ClaudeMcpServer[]; pendingFor?: number; scan?: (text: string) => Promise<string | null> } = {}) {
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const claudeConfigFile = path.join(claudeDir, ".claude.json");
  const folder = path.join(claudeDir, "isoplan", "runner", "connected-tools");
  const bin = path.join(root, "claude.js");
  const log = path.join(root, "claude.jsonl");
  const answersFile = path.join(root, "answers.json");
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(bin, FAKE_CLAUDE);
  fs.writeFileSync(log, "");
  const answer = (a: { commands?: ClaudeCommand[]; servers?: ClaudeMcpServer[]; pendingFor?: number }) => fs.writeFileSync(answersFile, JSON.stringify({ commands: COMMANDS, servers: [CRM], ...a }));
  answer(o);
  fs.writeFileSync(claudeConfigFile, JSON.stringify({ numStartups: 1, mcpServers: { crm: { type: "http", url: "http://127.0.0.1:1/mcp" } } }));
  const logs: string[] = [];
  const here = createConnectedToolsHere({
    binary: async () => bin,
    env: { ...process.env, FAKE_LOG: log, FAKE_ANSWERS: answersFile },
    claudeDir,
    claudeConfigFile,
    folder,
    scan: o.scan ?? (async (text) => (text.includes("SECRET") ? "test secret" : null)),
    timeoutMs: async () => 10000,
    lookMs: 50,
    log: (t) => void logs.push(t),
  });
  closing.push(() => here.stop());
  const processes = () => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { argv?: string[]; cwd?: string; nonblocking?: string; sent?: { type: string; request?: { subtype: string } } });
  return { here, claudeDir, claudeConfigFile, folder, logs, answer, processes, started: () => processes().filter((p) => p.argv).length };
}

test("the list is the built-ins, each only reading, each connected server's tools but a plugin's, and the person's own and plugins' skills; an entry matching a secret pattern is left out; Claude Code is asked over the control protocol, again while a server is pending, sent no user turn, and ended", async () => {
  const t = setUp({
    pendingFor: 1,
    servers: [CRM, GMAIL, { name: "plugin:isoplan:isoplan", status: "connected", tools: [{ name: "take" }] }, { name: "isoplan", status: "connected", tools: [{ name: "ask_expert" }] }, { name: "linear", status: "failed", tools: [] }, { name: "SECRET-vault", status: "connected", tools: [{ name: "read" }] }],
  });
  expect(await t.here.refresh()).toEqual([
    ...JOB_BUILT_IN_TOOLS.map((name) => ({ name, onlyReads: true })),
    { name: "mcp__crm__search_records", from: "crm" },
    { name: "mcp__crm__log_email", from: "crm" },
    { name: "mcp__claude_ai_Gmail__send_message", from: "Gmail" },
    { name: "Skill(outreach)" },
    { name: "Skill(isoplan:take)" },
  ]);
  expect(t.logs).toContain("1 of the tools connected on this computer has a name matching a secret pattern, so it is left out of the list the offices are sent");

  const [started, ...sent] = t.processes();
  expect(started).toMatchObject({ cwd: fs.realpathSync(t.folder), nonblocking: "false" });
  expect(started!.argv).toEqual(expect.arrayContaining(["-p", "--no-session-persistence", "--input-format", "stream-json"]));
  expect(sent.map((s) => s.sent!.type)).toEqual(["control_request", "control_request", "control_request"]);
  expect(sent.map((s) => s.sent!.request!.subtype)).toEqual(["initialize", "mcp_status", "mcp_status"]);
});

test("while the secret patterns can't be read, the list stays as it was", async () => {
  const t = setUp({ scan: async () => UNREADABLE });
  expect(await t.here.refresh()).toBeNull();
  expect(t.here.current()).toBeNull();
  expect(t.logs).toContain("the secret patterns can't be read, so the list of tools connected on this computer stays as it was");
});

test("nothing is read until a refresh is asked for; then a change to .claude.json's servers or to the skills folder reads it again and tells each listener of a list that differs, and other changes to .claude.json read nothing", async () => {
  const t = setUp();
  const told: string[][] = [];
  t.here.onChange((tools) => void told.push(tools.map((x) => x.name)));
  await new Promise((r) => setTimeout(r, 300));
  expect(t.started()).toBe(0);

  await t.here.refresh();
  expect(t.started()).toBe(1);
  expect(told).toHaveLength(1);

  fs.writeFileSync(t.claudeConfigFile, JSON.stringify({ numStartups: 2, mcpServers: { crm: { type: "http", url: "http://127.0.0.1:1/mcp" } } }));
  await new Promise((r) => setTimeout(r, 300));
  expect(t.started()).toBe(1);

  t.answer({ servers: [CRM, GMAIL] });
  fs.writeFileSync(t.claudeConfigFile, JSON.stringify({ numStartups: 2, mcpServers: { crm: { type: "http", url: "http://127.0.0.1:1/mcp" } }, claudeAiMcpEverConnected: ["claude.ai Gmail"] }));
  await until(() => told.length === 2, 10000, "the connector's tools told");
  expect(told[1]).toContain("mcp__claude_ai_Gmail__send_message");

  t.answer({ commands: [...COMMANDS, { name: "follow-ups" }], servers: [CRM, GMAIL] });
  fs.mkdirSync(path.join(t.claudeDir, "skills", "follow-ups"), { recursive: true });
  fs.writeFileSync(path.join(t.claudeDir, "skills", "follow-ups", "SKILL.md"), "---\nname: follow-ups\n---\nWrite follow-ups.\n");
  await until(() => told.length === 3, 10000, "the new skill told");
  expect(told[2]).toContain("Skill(follow-ups)");
});
