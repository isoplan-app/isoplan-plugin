// The tools connected on this computer (isoplan-app#450, ADR 0015), the list each office that takes
// builder-made employees is sent (`connected-tools`, builder-employee-link.ts) and a saved job is
// checked against (builder-employees.ts). Isoplan reads nothing a tool says about itself.
//
// - Read from one hidden Claude Code process, as Claude Code would load the person's own tools:
//   their user settings and plugins, their MCP servers (each waited for, MCP_CONNECTION_NONBLOCKING
//   =false) and claude.ai connectors, their skills; no hook runs (NO_HOOKS), nothing is saved
//   (--no-session-persistence). It is asked over the stream-json control protocol, as the Agent SDK
//   asks: `initialize` for the skills and commands, `mcp_status` for each server and its tools, again
//   while a server is still `pending`. It is sent no user turn, so it makes no model request, and it
//   is ended once answered or after `timeoutMs`. (Its init event comes only after a user turn,
//   and the turn's model request follows it within milliseconds, so the init event is not read.)
// - The list: JOB_BUILT_IN_TOOLS, each `onlyReads`; each tool of a connected server, `from` its name
//   (a claude.ai connector's without "claude.ai "), except a plugin's server's, which a job can't
//   load (job-tools-on-this-computer.ts); each skill or command of the person's own or a plugin's,
//   `Skill(<name>)`, never one built into Claude Code. Only names a job may list (JobToolSchema),
//   each once, at most MAX_CONNECTED_TOOLS.
// - Each entry is secret-checked whole, its name and `from`, and one with a match is left out. While
//   the patterns can't be read, the list stays as it was.
// - Read again on `refresh` (each link that takes builder-made employees asks), and when the parts of
//   .claude.json that hold MCP servers and connectors, or the skills or commands folder, change: looked
//   at every `lookMs`, once a refresh has been asked for, rather than watched (fs.watch misses
//   changes on some file systems). A refresh while a read is under way joins it.

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { JOB_BUILT_IN_TOOLS, JobToolSchema, MAX_CONNECTED_TOOLS, type ConnectedTool } from "@isoplan/protocol";
import { claudeCommand } from "./claude-binary.js";
import { forkEnv, hiddenSpawn, killTree, NO_HOOKS, type Spawn } from "./claude.js";
import { mcpNameOf } from "./job-tools-on-this-computer.js";
import { UNREADABLE } from "./scan.js";

/** The hidden process's command line: no prompt, no model request, nothing saved. */
export const CONNECTED_TOOLS_ARGS = ["-p", "--no-session-persistence", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", ...NO_HOOKS, "--permission-mode", "dontAsk"];

// How long before a server still `pending` is asked about again.
const PENDING_AGAIN_MS = 500;
const CONNECTOR_PREFIX = "claude.ai ";

/** One command of Claude Code's `initialize` answer. */
export interface ClaudeCommand {
  name?: unknown;
  builtin?: unknown;
}
/** One server of Claude Code's `mcp_status` answer. */
export interface ClaudeMcpServer {
  name?: unknown;
  status?: unknown;
  tools?: unknown;
}

const jobMayList = (name: string) => JobToolSchema.safeParse(name).success;

/** The tools a job could use here, from Claude Code's answers, before the secret check. */
export function connectedToolsOf(commands: readonly ClaudeCommand[], servers: readonly ClaudeMcpServer[]): ConnectedTool[] {
  const tools = new Map<string, ConnectedTool>();
  const add = (tool: ConnectedTool) => {
    if (!tools.has(tool.name) && tools.size < MAX_CONNECTED_TOOLS && jobMayList(tool.name)) tools.set(tool.name, tool);
  };
  for (const name of JOB_BUILT_IN_TOOLS) add({ name, onlyReads: true });
  for (const server of servers) {
    if (server.status !== "connected" || typeof server.name !== "string" || mcpNameOf(server.name).startsWith("plugin_")) continue;
    const from = (server.name.startsWith(CONNECTOR_PREFIX) ? server.name.slice(CONNECTOR_PREFIX.length) : server.name).trim().slice(0, 200);
    for (const tool of Array.isArray(server.tools) ? server.tools : []) {
      const name = (tool as { name?: unknown })?.name;
      if (typeof name === "string") add({ name: `mcp__${mcpNameOf(server.name)}__${name}`, ...(from && { from }) });
    }
  }
  for (const command of commands) if (command.builtin !== true && typeof command.name === "string") add({ name: `Skill(${command.name})` });
  return [...tools.values()];
}

export interface ConnectedToolsHereOptions {
  binary: () => Promise<string | null>;
  env: Record<string, string | undefined>;
  /** Where Claude Code keeps its config: .claude.json, and its skills and commands folders. */
  claudeDir: string;
  claudeConfigFile: string;
  /** A folder of Isoplan's own the hidden process runs in. */
  folder: string;
  scan: (text: string) => Promise<string | null>;
  /** How long the hidden process may take to answer. */
  timeoutMs: () => Promise<number>;
  /** How often .claude.json and the skills and commands folders are looked at. */
  lookMs: number;
  log: (text: string) => void;
  spawn?: Spawn;
}

export interface ConnectedToolsHere {
  /** Reads the list again; a read under way is joined. Settles with the list, or null when none could be read yet. */
  refresh(): Promise<ConnectedTool[] | null>;
  /** The list as last read, or null before the first. */
  current(): ConnectedTool[] | null;
  /** The list once a read under way has ended. */
  settled(): Promise<ConnectedTool[] | null>;
  /** Told each time a read gives a list that differs from the one before. */
  onChange(listener: (tools: ConnectedTool[]) => void): void;
  stop(): void;
}

type Answers = { commands: ClaudeCommand[]; servers: ClaudeMcpServer[] };

/** Asks one hidden Claude Code process for its commands and servers, over the control protocol, and ends it. */
function askClaude(child: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<Answers> {
  return new Promise((resolve, reject) => {
    const answers: { commands?: ClaudeCommand[]; servers?: ClaudeMcpServer[] } = {};
    let buffer = "";
    let stderr = "";
    let asked = 0;
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin.end();
      killTree(child);
      if (error) reject(error);
      else resolve({ commands: answers.commands ?? [], servers: answers.servers ?? [] });
    };
    const timer = setTimeout(() => finish(new Error(`no answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
    const ask = (subtype: "initialize" | "mcp_status") => child.stdin.write(JSON.stringify({ type: "control_request", request_id: `${subtype}-${++asked}`, request: { subtype } }) + "\n");
    const onAnswer = (e: Record<string, any>) => {
      const r = e.response && typeof e.response === "object" ? e.response : {};
      const id = String(r.request_id ?? "");
      if (r.subtype !== "success") return finish(new Error(`Claude Code refused ${id.replace(/-\d+$/, "")}${typeof r.error === "string" ? `: ${r.error}` : ""}`));
      const body = r.response && typeof r.response === "object" ? r.response : {};
      if (id.startsWith("initialize-")) answers.commands = Array.isArray(body.commands) ? body.commands : [];
      else if (id.startsWith("mcp_status-")) {
        const servers: ClaudeMcpServer[] = Array.isArray(body.mcpServers) ? body.mcpServers : [];
        if (servers.some((s) => s?.status === "pending")) return void setTimeout(() => !done && ask("mcp_status"), PENDING_AGAIN_MS);
        answers.servers = servers;
      }
      if (answers.commands && answers.servers) finish();
    };
    child.stdout.setEncoding("utf8").on("data", (piece: string) => {
      buffer += piece;
      let nl;
      while (!done && (nl = buffer.indexOf("\n")) >= 0) {
        const text = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        let e: unknown;
        try {
          e = JSON.parse(text);
        } catch {
          continue; // not an event: Claude Code's own output
        }
        if (e && typeof e === "object" && (e as { type?: unknown }).type === "control_response") onAnswer(e as Record<string, any>);
      }
    });
    child.stderr.setEncoding("utf8").on("data", (piece: string) => (stderr = (stderr + piece).slice(-2000)));
    child.stdin.on("error", () => {});
    child.on("error", (err) => finish(new Error(`couldn't run claude: ${err.message}`)));
    child.on("close", (code) => finish(new Error(`claude exited${code === null ? "" : ` with code ${code}`} before it answered${stderr.trim() ? `: ${stderr.trim().split("\n").slice(-3).join(" ")}` : ""}`)));
    ask("initialize");
    ask("mcp_status");
  });
}

const readText = (file: string) => fs.readFile(file, "utf8").catch(() => null);

export function createConnectedToolsHere(o: ConnectedToolsHereOptions): ConnectedToolsHere {
  const spawn = o.spawn ?? hiddenSpawn;
  const listeners: ((tools: ConnectedTool[]) => void)[] = [];
  let list: ConnectedTool[] | null = null;
  let reading: Promise<ConnectedTool[] | null> | null = null;
  let wanted = false;
  let stopped = false;
  let lastLook: string | null = null;
  let timer: NodeJS.Timeout | null = null;

  // What the list is read from, short of asking Claude Code: the servers and connectors in .claude.json, and the skills and commands on disk.
  async function look(): Promise<string> {
    let config: Record<string, unknown> = {};
    try {
      config = JSON.parse((await readText(o.claudeConfigFile)) ?? "{}") ?? {};
    } catch {
      // Half-written: read again at the next look.
    }
    const entries = async (dir: string) =>
      Promise.all(
        (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).map(async (e) => {
          const file = e.isDirectory() ? path.join(dir, e.name, "SKILL.md") : path.join(dir, e.name);
          return `${e.name}:${(await fs.stat(file).catch(() => null))?.mtimeMs ?? ""}`;
        }),
      );
    return JSON.stringify([config.mcpServers ?? null, config.claudeAiMcpEverConnected ?? null, (await entries(path.join(o.claudeDir, "skills"))).sort(), (await entries(path.join(o.claudeDir, "commands"))).sort()]);
  }

  async function read(): Promise<ConnectedTool[] | null> {
    const bin = await o.binary();
    if (!bin) return (o.log("couldn't list the tools connected on this computer: no claude binary was found"), list);
    const timeoutMs = await o.timeoutMs();
    await fs.mkdir(o.folder, { recursive: true });
    // A read that fails is tried again at the next change or link, not at every look.
    lastLook = await look();
    let answers: Answers;
    try {
      answers = await askClaude(spawn([...claudeCommand(bin), ...CONNECTED_TOOLS_ARGS], { cwd: o.folder, env: { ...forkEnv(o.env), MCP_CONNECTION_NONBLOCKING: "false" } }), timeoutMs);
    } catch (err) {
      o.log(`couldn't list the tools connected on this computer: ${(err as Error).message}`);
      return list;
    }
    const kept: ConnectedTool[] = [];
    let held = 0;
    for (const tool of connectedToolsOf(answers.commands, answers.servers)) {
      const hit = await o.scan(tool.from === undefined ? tool.name : `${tool.name}\n${tool.from}`);
      if (hit === UNREADABLE) return (o.log("the secret patterns can't be read, so the list of tools connected on this computer stays as it was"), list);
      if (hit) held++;
      else kept.push(tool);
    }
    if (held) o.log(`${held} of the tools connected on this computer ${held === 1 ? "has a name" : "have names"} matching a secret pattern, so ${held === 1 ? "it is" : "they are"} left out of the list the offices are sent`);
    const changed = list === null || JSON.stringify(list) !== JSON.stringify(kept);
    list = kept;
    if (changed && !stopped) for (const l of listeners) l(kept);
    return kept;
  }

  const refresh = () => {
    wanted = true;
    if (stopped) return Promise.resolve(list);
    reading ??= read()
      .catch((err: Error) => (o.log(`couldn't list the tools connected on this computer: ${err.message}`), list))
      .finally(() => (reading = null));
    return reading;
  };

  async function lookAgain() {
    if (wanted && !reading && lastLook !== null && (await look()) !== lastLook) await refresh();
    if (stopped) return;
    timer = setTimeout(() => void lookAgain(), o.lookMs);
    timer.unref?.();
  }
  timer = setTimeout(() => void lookAgain(), o.lookMs);
  timer.unref?.();

  return {
    refresh,
    current: () => list,
    settled: () => reading ?? Promise.resolve(list),
    onChange: (l) => void listeners.push(l),
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
