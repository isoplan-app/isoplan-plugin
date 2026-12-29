// What the tests of a hook-fed source share: a store in a temp folder, a repo made up at a path of
// either kind, so Windows and macOS are both tested on both, and events written by hand.

import path from "node:path";
import type { Facts } from "@isoplan/protocol";
import type { Config } from "../config.js";
import { defaults, tempRoot } from "../fixture.js";
import { pathKey, type Where } from "../git.js";
import { projectOf } from "../identity.js";
import type { AgentEvent, AgentEventData, AgentEventName } from "./event.js";
import { createAgentSessions, type AgentSessions } from "./sessions.js";

export const ROOT_COMMIT = "5f2c9d0e7a1b3c4d5e6f708192a3b4c5d6e7f809";

/** A repo at `root`, checked out on `branch`, and the folders in it: no disk is read. */
export function madeUpRepo(root: string, branch: string | null = "main", folders: string[] = ["src"]) {
  const top = root.replaceAll("\\", "/");
  const where: Where = { toplevel: top, commonDir: `${top}/.git`, branch };
  const dirs = new Set([top, ...folders.map((f) => `${top}/${f}`)].map(pathKey));
  const inside = (p: string) => pathKey(p) === pathKey(top) || pathKey(p).startsWith(`${pathKey(top)}/`);
  return {
    where,
    resolve: async (dir: string) => (inside(dir) ? where : null),
    projectOf: (w: Where) => projectOf(null, w, w.toplevel, "test-machine"),
    rootCommit: () => ROOT_COMMIT,
    io: {
      listDir: async () => [],
      stat: async (p: string) => (dirs.has(pathKey(p)) ? { isDir: true, mtimeMs: 0, size: 0 } : null),
      isDirSync: (p: string) => dirs.has(pathKey(p)),
    },
  };
}
export type MadeUpRepo = ReturnType<typeof madeUpRepo>;

export interface Store {
  sessions: AgentSessions;
  claudeDir: string;
  logged: string[];
  /** `session`'s facts at `now`, by default a second after it was last heard of. */
  facts(session: string, now?: number): Promise<Facts | null>;
}

/** A store of Codex sessions, loaded as the runner does at its start; one made again on the same `claudeDir` is a runner that started again. */
export async function storeIn(repo: MadeUpRepo, { claudeDir = tempRoot(), config = {} as Partial<Config>, windows = /^[A-Za-z]:/.test(repo.where.toplevel) } = {}): Promise<Store> {
  const logged: string[] = [];
  const all = { ...defaults, ...config };
  const sessions = createAgentSessions("codex", { ...repo.io, claudeDir, windows, home: windows ? "C:/Users/sam" : "/Users/sam", log: (t) => logged.push(t) }, () => all);
  await sessions.load();
  return {
    sessions,
    claudeDir,
    logged,
    async facts(session, now = (sessions.state(session)?.lastAt ?? 0) + 1000) {
      const read = await sessions.read({ sessionId: session, cwd: repo.where.toplevel, now, config: all, resolve: repo.resolve, projectOf: repo.projectOf, rootCommit: repo.rootCommit });
      return read.facts;
    },
  };
}

export const takeAll = async (store: Store, events: AgentEvent[]): Promise<void> => {
  for (const event of events) await store.sessions.take(event);
};

/** Writes a session's events by hand, a second apart from `start`, in the shape Codex sends them. */
export function by(session: string, cwd: string, { thread = session, start = Date.parse("2026-12-24T12:00:00Z") } = {}) {
  let at = start;
  let turn = 0;
  let calls = 0;
  const common = () => ({ transcript_path: null, cwd, model: "gpt-6-sol", permission_mode: "default", turn_id: `${thread}-turn-${turn}` });
  const event = <N extends AgentEventName>(name: N, data: Partial<AgentEventData[N]>, more: { at?: number } = {}): AgentEvent => {
    at += 1000;
    return { source: "codex", session, thread, at: more.at ?? at, event: name, data: { ...common(), ...data } } as unknown as AgentEvent;
  };
  return {
    now: () => at,
    /** Lets `ms` go by before the next event. */
    wait: (ms: number) => void (at += ms),
    start: (source = "startup") => event("SessionStart", { source }),
    prompt(text: string) {
      turn++;
      return event("UserPromptSubmit", { prompt: text });
    },
    tool: (name: string, input: unknown, more: Partial<AgentEventData["PreToolUse"]> = {}) => event("PreToolUse", { tool_name: name, tool_input: input, tool_use_id: `${thread}-call-${++calls}`, ...more }),
    patch: (...files: string[]) =>
      event("PreToolUse", { tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n${files.map((f) => `*** Update File: ${f}\n@@\n-a\n+b\n`).join("")}*** End Patch\n` }, tool_use_id: `${thread}-call-${++calls}` }),
    done: (name = "Bash", response: unknown = "", id = `${thread}-call-${calls}`, input: unknown = {}) => event("PostToolUse", { tool_name: name, tool_input: input, tool_response: response, tool_use_id: id }),
    model: (tokens: { input: number; cached?: number; written?: number; output: number }, more: Partial<AgentEventData["PostModelRequest"]> = {}) =>
      event("PostModelRequest", {
        thread_id: thread,
        kind: "sampling",
        request_id: `${thread}-request-${++calls}`,
        attempt_number: 1,
        status: "completed",
        error: null,
        response_id: `${thread}-response-${calls}`,
        token_usage: { input_tokens: tokens.input, cached_input_tokens: tokens.cached ?? 0, cache_write_input_tokens: tokens.written ?? 0, output_tokens: tokens.output, reasoning_output_tokens: 0, total_tokens: tokens.input + tokens.output },
        ...more,
      }),
    stop: (said: string | null = "Done.", active = false) => event("Stop", { stop_hook_active: active, last_assistant_message: said }),
    interrupt: () => event("Interrupt", {}),
    /** Isoplan used up a prompt typed into the turn, which ended it. */
    usedUp: () => event("Interrupt", { usedUp: true }),
    event,
  };
}

/** Where the store keeps `session`. */
export const savedFile = (claudeDir: string, session: string) => path.join(claudeDir, "isoplan", "agent-sessions", "codex", `${session}.json`);
