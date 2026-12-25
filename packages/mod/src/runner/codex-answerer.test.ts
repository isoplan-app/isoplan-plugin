// Asking a Codex session, with a stand-in for Codex here; kit-codex/ask-session.test.ts asks a real one.

import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { alive } from "../wake/lock.js";
import type { Lead } from "./answerer.js";
import { codexEnv, codexForkArgs, createCodexAnswerer } from "./codex-answerer.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const THREAD = "019b4f3a-6c21-7d40-9a5e-3f2b1c0d9e8f";
const SESSION = `codex:${THREAD}`;

test("the command line is pinned, flag by flag", () => {
  expect(codexForkArgs(THREAD, "gpt-6-sol", ["github", "a.b"])).toEqual([
    "exec",
    "-s",
    "read-only",
    "--disable",
    "hooks",
    "--disable",
    "plugins",
    "--disable",
    "apps",
    "--disable",
    "shell_tool",
    "--disable",
    "unified_exec",
    "-c",
    "notify=[]",
    "-c",
    'approval_policy="never"',
    // A name with a dot would be read as two, and a table replaces what is before it.
    "-c",
    'mcp_servers={"a.b"={enabled=false}}',
    "-c",
    "mcp_servers.github.enabled=false",
    "--skip-git-repo-check",
    "-m",
    "gpt-6-sol",
    "fork",
    "--json",
    "--ephemeral",
    THREAD,
    "-",
  ]);
  // With the session's model unknown, the one of the person's settings.
  expect(codexForkArgs(THREAD, null, [])).not.toContain("-m");
});

test("what ties a process to the session it was started from goes; the person's logins stay", () => {
  expect(codexEnv({ PATH: "/bin", CODEX_API_KEY: "k", CODEX_HOME: "/elsewhere", CODEX_THREAD_ID: "t", CODEX_SANDBOX_NETWORK_DISABLED: "1", CLAUDECODE: "1", GONE: undefined }, "/home/.codex")).toEqual({ PATH: "/bin", CODEX_API_KEY: "k", CODEX_HOME: "/home/.codex" });
});

// Logs what it was run with and, for a fork, what it read. `mode` says how the fork goes.
const FAKE = `
const fs = require("fs");
const { log: file, mode } = JSON.parse(fs.readFileSync(__filename + ".json", "utf8"));
const args = process.argv.slice(2);
const log = (x) => fs.appendFileSync(file, JSON.stringify({ pid: process.pid, args, home: process.env.CODEX_HOME, cwd: process.cwd(), ...x }) + "\\n");
const out = (...events) => { for (const e of events) console.log(JSON.stringify(e)); };
const fail = (text) => { console.error(text); process.exit(1); };
let asked = "";
process.stdin.on("data", (d) => (asked += d)).on("end", () => {
  if (args.includes("list")) {
    log({});
    if (mode === "no-list") fail("Error: config.toml is broken");
    const lists = fs.readFileSync(file, "utf8").split("\\n").filter((l) => l.includes('"list"')).length;
    console.log(JSON.stringify((mode === "server-gone" && lists > 1 ? ["docs"] : ["github", "docs"]).map((name) => ({ name, enabled: true }))));
    return;
  }
  log({ asked });
  if (mode === "server-gone" && args.includes("mcp_servers.github.enabled=false")) fail("Error loading config.toml: invalid transport in mcp_servers.github");
  if (mode === "logged-out") fail("Error: Not logged in. Run \`codex login\` or set CODEX_API_KEY.");
  if (mode === "unknown") fail("Error: thread/read: thread/read failed: thread not loaded: x (code -32600)");
  if (mode === "hang") return setInterval(() => {}, 1000);
  out({ type: "thread.started", thread_id: "f" }, { type: "turn.started" }, { type: "error", message: "Reconnecting... 1/5" }, { type: "item.completed", item: { type: "error", text: "a warning" } });
  if (mode === "limit") { out({ type: "turn.failed", error: { message: "You've hit your usage limit." } }); process.exit(1); }
  if (mode !== "nothing") out({ type: "item.completed", item: { type: "agent_message", text: "I'll look." } }, { type: "item.completed", item: { type: "agent_message", text: "  It was 79.16%.\\n" } });
  out({ type: "turn.completed", usage: { input_tokens: 299510, output_tokens: 20 } });
});
`;

function fake(mode = "") {
  const root = tempRoot();
  const script = path.join(root, "codex.js");
  const log = path.join(root, "log.jsonl");
  fs.writeFileSync(script, FAKE);
  fs.writeFileSync(`${script}.json`, JSON.stringify({ log, mode }));
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(root, "lead-")));
  const lead: Lead = { cwd, working: false, compacted: false, context: 9000, lastActive: Date.now() };
  const tracked: { kind: string; session: string; folder: string }[] = [];
  const answerer = createCodexAnswerer({
    codex: async () => (mode === "no-codex" ? null : { command: [process.execPath, mode === "not-there" ? path.join(root, "gone.js") : script], home: path.join(root, "home") }),
    lead: async (id) => (id === THREAD ? lead : null),
    model: () => "gpt-6-sol",
    prompt: async () => "Answer from this conversation.\n\n{{request}}\n",
    track: (_child, about) => void tracked.push(about),
  });
  const runs = () => fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { pid: number; args: string[]; home: string; cwd: string; asked?: string });
  return { answerer, lead, tracked, runs, root, ask: (timeoutMs = 20_000) => answerer.ask(SESSION, lead, { instructions: "for Claude Code", request: "What was {{request}} covered?", timeoutMs }) };
}

test("a fork gets its instructions and the request as one prompt, with the person's own servers off; its last message is the answer", async () => {
  const f = fake();
  // What Codex says it used is the whole session's, so nothing is said of it.
  expect(await f.ask()).toEqual({ ok: true, text: "It was 79.16%.", usage: null });
  const [list, fork, ...more] = f.runs();
  expect(list!.args).toEqual(["--disable", "plugins", "mcp", "list", "--json"]);
  expect(fork).toMatchObject({ args: codexForkArgs(THREAD, "gpt-6-sol", ["github", "docs"]), asked: "Answer from this conversation.\n\nWhat was {{request}} covered?\n" });
  for (const run of [list!, fork!]) expect([fs.realpathSync(run.cwd), run.home]).toEqual([f.lead.cwd, path.join(f.root, "home")]);
  expect(more).toEqual([]);
  // Both are in the process registry while they run.
  expect(f.tracked).toEqual(Array(2).fill({ kind: "fork", session: SESSION, folder: f.lead.cwd }));
});

test("a server the person took out in between has the names read again, once", async () => {
  const f = fake("server-gone");
  expect(await f.ask()).toMatchObject({ ok: true });
  expect(f.runs().map(({ args }) => args.filter((a) => a.startsWith("mcp_servers")))).toEqual([[], ["mcp_servers.github.enabled=false", "mcp_servers.docs.enabled=false"], [], ["mcp_servers.docs.enabled=false"]]);
});

test.each([
  ["logged-out", "not-set-up", /Not logged in/],
  ["no-codex", "no-codex", /where Codex is/],
  ["not-there", "not-set-up", /couldn't start codex/],
  // One of theirs would start with it.
  ["no-list", "not-set-up", /config\.toml is broken/],
  ["unknown", "failed", /thread not loaded/],
  ["limit", "failed", /usage limit/],
  ["nothing", "failed", /answered with nothing/],
])("a Codex that is %s gives no answer: %s, with why for the log", async (mode, kind, why) => {
  expect(await fake(mode).ask()).toEqual({ ok: false, kind, detail: expect.stringMatching(why), usage: null });
});

test("a fork that doesn't answer in time is ended, and so is one still running as Isoplan's app stops", async () => {
  const late = fake("hang");
  expect(await late.ask(1500)).toEqual({ ok: false, kind: "timed-out", detail: "no answer within 2 s", usage: null });
  await expect.poll(() => alive(late.runs()[1]!.pid)).toBe(false);

  const stopped = fake("hang");
  const asked = stopped.ask();
  await expect.poll(() => fs.existsSync(path.join(stopped.root, "log.jsonl")) && stopped.runs().length).toBe(2);
  stopped.answerer.close();
  expect(await asked).toMatchObject({ ok: false, kind: "failed" });
  expect(alive(stopped.runs()[1]!.pid)).toBe(false);
});

test("only a Codex session has a lead here, by its bare id", async () => {
  const { answerer, lead } = fake();
  expect(await answerer.lead(SESSION)).toEqual(lead);
  for (const other of [THREAD, `claude-code:${THREAD}`, `codex:${THREAD}/sub`, "codex:-p", "codex:"]) expect(await answerer.lead(other)).toBeNull();
});
