// A thread's replies and their tokens. Codex 0.153 and later write a `token_usage_record` for each reply, which is the
// better source. All versions write `token_count` events: a running total and the last reply's part of it, sent again
// unchanged at other moments, so only one that moves the total is a reply. They are read up to the file's first record.
//
// `raw_response_completed` is never read: it copies an approval review's usage, which has a file of its own.

import type { Day, Tokens } from "../types.js";
import type { Head } from "./session-head.js";
import { fields, text, UnknownShape, type Entry, type Fields } from "./values.js";

export interface Replies {
  /** The days it replied, also with a model that doesn't say its tokens. */
  days: Day[];
  /** By day, then by the model's name as Codex has it. */
  tokens: Record<Day, Record<string, Tokens>>;
}

/** What a reply counts under when the file names no model for it; no known model, so "other" in the totals. */
const NO_MODEL = "unknown";

const OUTPUT_ITEMS = new Set(["reasoning", "function_call", "custom_tool_call", "local_shell_call"]);

export function repliesOf(head: Head) {
  const models = new Map<string, string>();
  const counted: { day: Day; turn: string | null; model: string | null; tokens: Tokens }[] = [];
  const days = new Set<Day>();
  const responses = new Set<string>();
  let hasRecord = false;
  let saysUsage = false;
  let hasOutput = false;
  let endedTurnWithOutput = false;
  let total: string | null = null;

  const add = (entry: Entry, turn: string | null, model: string | null, tokens: Tokens) => {
    if (!entry.day) throw new UnknownShape("a reply with no time");
    days.add(entry.day);
    counted.push({ day: entry.day, turn, model, tokens });
  };

  const seeRecord = (entry: Entry) => {
    saysUsage = true;
    const { payload } = entry;
    if (payload.thread_id !== head.id) return;
    hasRecord = true;
    // With the turn too: some servers number their replies anew each time a session is resumed.
    const response = text(payload.response_id) && `${payload.turn_id} ${payload.response_id}`;
    if (response && responses.has(response)) return;
    if (response) responses.add(response);
    add(entry, text(payload.turn_id), text(payload.model), tokensOf(payload.usage));
  };

  const seeTokenCount = (entry: Entry, turn: string | null, isOwn: boolean) => {
    saysUsage = true;
    const { info } = entry.payload;
    if (hasRecord || info === null || info === undefined) return;
    const last = tokensOf(fields(info).last_token_usage);
    const now = JSON.stringify(tokensOf(fields(info).total_token_usage));
    // A thread that goes on from another's lines starts with that one's total: until it has output of its own, a total
    // is the other's, told again.
    const isMoved = total === null ? !head.continues || hasOutput : now !== total;
    total = now;
    // All zero is an estimate of the context after a compaction, not a reply.
    if (isMoved && isOwn && last.written + last.newRead + last.reRead > 0) add(entry, turn, null, last);
  };

  return {
    see(entry: Entry, turn: string | null, isOwn: boolean): void {
      const { type, payload } = entry;
      const kind = type === "event_msg" || type === "response_item" ? payload.type : null;
      if (type === "turn_context" && text(payload.turn_id) && text(payload.model)) models.set(payload.turn_id as string, payload.model as string);
      else if (type === "token_usage_record") seeRecord(entry);
      else if (type === "event_msg" && kind === "token_count") seeTokenCount(entry, turn, isOwn);
      else if (isOwn && kind === "task_complete") endedTurnWithOutput ||= hasOutput;
      else if (isOwn && type === "response_item" && (OUTPUT_ITEMS.has(kind as string) || (kind === "message" && payload.role === "assistant"))) {
        hasOutput = true;
        if (entry.day) days.add(entry.day);
      }
    },
    result(): Replies {
      if (endedTurnWithOutput && !saysUsage) throw new UnknownShape("replies with no usage");
      const tokens: Replies["tokens"] = {};
      for (const reply of counted) {
        const model = reply.model ?? (reply.turn && models.get(reply.turn)) ?? NO_MODEL;
        addTokens((tokens[reply.day] ??= {}), model || NO_MODEL, reply.tokens);
      }
      return { days: [...days].sort(), tokens };
    },
  };
}

/** Adds `tokens` to what `model` has. */
export function addTokens(byModel: Record<string, Tokens>, model: string, tokens: Tokens): void {
  const sum = (byModel[model] ??= { written: 0, newRead: 0, reRead: 0 });
  sum.written += tokens.written;
  sum.newRead += tokens.newRead;
  sum.reRead += tokens.reRead;
}

// Codex counts what it read from the cache inside `input_tokens`, and reasoning inside `output_tokens`. What it wrote
// to the cache is inside the input too, unless the total says that came on top.
function tokensOf(value: unknown): Tokens {
  const usage = fields(value);
  const input = countOf(usage, "input_tokens");
  const written = countOf(usage, "output_tokens");
  const reRead = Math.min(countOf(usage, "cached_input_tokens"), input);
  const cacheWrite = usage.cache_write_input_tokens === undefined ? 0 : countOf(usage, "cache_write_input_tokens");
  const isOnTop = cacheWrite > 0 && typeof usage.total_tokens === "number" && usage.total_tokens >= input + written + cacheWrite;
  return { written, newRead: input - reRead + (isOnTop ? cacheWrite : 0), reRead };
}

function countOf(usage: Fields, field: string): number {
  const value = usage[field];
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new UnknownShape(`no ${field}`);
  return value as number;
}
