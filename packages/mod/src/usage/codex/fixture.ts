// Made-up Codex recordings for the tests, in the shapes the real Codex wrote against a stand-in model (0.130, 0.147 and
// 0.180, Dec 2026), with everything the counter doesn't read left out.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import type { AgentUsage, Day } from "../types.js";
import { codexReader, type CodexReaderOptions } from "./reader.js";

export type Line = Record<string, unknown> & { payload: Record<string, unknown> };

/** Minutes after noon here on 10 Dec 2026, so a test's day is the same in every time zone. */
export const at = (minutes: number): string => new Date(2026, 11, 10, 12, minutes).toISOString();
export const DAY: Day = "2026-12-10";
export const NEXT_DAY: Day = "2026-12-11";
export const A_DAY = 24 * 60;

/** A UUIDv7 made `minutes` after noon, `n` apart from others of that minute. */
export function uuid(minutes: number, n = 0): string {
  const ms = new Date(at(minutes)).getTime().toString(16).padStart(12, "0");
  return `${ms.slice(0, 8)}-${ms.slice(8)}-7000-8000-${n.toString(16).padStart(12, "0")}`;
}

export const line = (minutes: number, type: string, payload: Record<string, unknown>): Line => ({ timestamp: at(minutes), type, payload });
export const event = (minutes: number, type: string, payload: Record<string, unknown> = {}): Line => line(minutes, "event_msg", { type, ...payload });
export const item = (minutes: number, type: string, payload: Record<string, unknown> = {}): Line => line(minutes, "response_item", { type, ...payload });

export const head = (id: string, minutes: number, payload: Record<string, unknown> = {}): Line =>
  line(minutes, "session_meta", { id, session_id: id, timestamp: at(minutes), cwd: "/work/none", originator: "codex-tui", cli_version: "0.180.0", source: "cli", thread_source: "user", ...payload });

export const subagentHead = (id: string, minutes: number, parent: string, root: string, payload: Record<string, unknown> = {}): Line =>
  head(id, minutes, { session_id: root, parent_thread_id: parent, source: { subagent: { thread_spawn: { parent_thread_id: parent, depth: 1 } } }, thread_source: "subagent", ...payload });

export const turnStart = (minutes: number, turn: string, model = "gpt-6-sol"): Line[] => [event(minutes, "task_started", { turn_id: turn }), line(minutes, "turn_context", { turn_id: turn, model })];

export const said = (minutes: number): Line => item(minutes, "message", { role: "assistant", content: [{ type: "output_text", text: "…" }] });

/** `[input, cached, output]`, as Codex has them: cached is part of input, and reasoning of output. */
export type Usage = [input: number, cached: number, output: number];
const usageOf = ([input, cached, output]: Usage) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, reasoning_output_tokens: Math.floor(output / 2), total_tokens: input + output });

export const record = (minutes: number, thread: string, turn: string, response: string, usage: Usage, extra: Record<string, unknown> = {}): Line =>
  line(minutes, "token_usage_record", { thread_id: thread, turn_id: turn, response_id: response, usage: usageOf(usage), ...extra });

export const tokenCount = (minutes: number, total: Usage, last: Usage): Line => event(minutes, "token_count", { info: { total_token_usage: usageOf(total), last_token_usage: usageOf(last) } });

/** A 0.180 session of one reply. */
export const oneReply = (id: string, minutes: number, usage: Usage = [100, 60, 10], payload: Record<string, unknown> = {}): Line[] => {
  const turn = uuid(minutes, 0xffff);
  return [head(id, minutes, payload), ...turnStart(minutes, turn), said(minutes), record(minutes, id, turn, "r1", usage), tokenCount(minutes, usage, usage), event(minutes, "task_complete", { turn_id: turn })];
};

export interface CodexFolder {
  root: string;
  codexHome: string;
  /** Writes a session's file, last written at noon on `day`, and gives its path. */
  write(id: string, lines: Line[], how?: { archived?: boolean; compressed?: boolean; day?: Day; tail?: string; name?: string }): string;
  /** Counts, going on from what `previous` came to, as history.json gives it back. */
  count(previous?: AgentUsage, options?: Partial<CodexReaderOptions>, outOfTime?: () => boolean): Promise<AgentUsage & { log: string[] }>;
  remove(): void;
}

export function codexFolder(): CodexFolder {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "isoplan-codex-usage-")));
  const codexHome = path.join(root, "codex");
  return {
    root,
    codexHome,
    write(id, lines, { archived = false, compressed = false, day = DAY, tail = "", name = `rollout-${day}T12-00-00-${id}` } = {}) {
      const folder = archived ? path.join(codexHome, "archived_sessions") : path.join(codexHome, "sessions", ...day.split("-"));
      fs.mkdirSync(folder, { recursive: true });
      const file = path.join(folder, `${name}.jsonl${compressed ? ".zst" : ""}`);
      const text = Buffer.from(lines.map((l) => JSON.stringify(l) + "\n").join("") + tail);
      fs.writeFileSync(file, compressed ? zlib.zstdCompressSync(text) : text);
      const noon = new Date(`${day}T12:00:00`);
      fs.utimesSync(file, noon, noon);
      return file;
    },
    async count(previous, options = {}, outOfTime = () => false) {
      const log: string[] = [];
      const read = codexReader({ homes: async () => [{ path: codexHome }], home: root, claudeDir: path.join(root, "claude"), scratch: [], sshHost: async (remote) => remote, ...options });
      const usage = await read({ now: new Date(at(0)), previous: previous && (JSON.parse(JSON.stringify(previous)) as AgentUsage), log: (l) => log.push(l), outOfTime });
      return { ...usage, log };
    },
    remove: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
