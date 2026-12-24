// An agent's tokens, from the model calls it tells of, one PostModelRequest each. Totals are only ever
// added to, and each call counts once however often it is told, since the office never takes a lower
// total than it has.
//
// Codex counts the cached tokens inside `input_tokens`, and `total_tokens` is that plus the output. A
// fact counts them apart, as Claude Code does, so what was cached is taken out of the input.

import type { AgentFact } from "@isoplan/protocol";
import { iso } from "../iso-time.js";
import type { AgentEventData, AgentTokenUsage } from "./event.js";
import { firstTime, type AgentState, type Tally, type TokenState } from "./session-state.js";

// A model may be priced higher for a prompt above this many tokens, so those calls are summed apart too.
const OVER = 100000;

const tally = (): Tally => ({ input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 });

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

function counted(usage: AgentTokenUsage): { counts: Tally; prompt: number } {
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  const cacheRead = Math.min(count(usage.cached_input_tokens), input);
  const cacheWrite = count(usage.cache_write_input_tokens);
  // Tokens written to the cache are inside the input too, unless the total says they came on top.
  const apart = count(usage.total_tokens) >= input + output + cacheWrite && cacheWrite > 0;
  const written = apart ? cacheWrite : Math.min(cacheWrite, input - cacheRead);
  return {
    counts: { input: apart ? input - cacheRead : input - cacheRead - written, cacheWrite: written, cacheWrite1h: 0, cacheRead, output },
    prompt: apart ? input + cacheWrite : input,
  };
}

/** Adds one model call to `agent`'s tokens, the first time it is told. */
export function addTokens(agent: AgentState, call: AgentEventData["PostModelRequest"], at: number): void {
  if (!call.token_usage || typeof call.token_usage !== "object" || typeof call.model !== "string" || !call.model) return;
  if (!firstTime(agent.requests, call.response_id ?? `${call.request_id}:${call.attempt_number}`)) return;
  const { counts, prompt } = counted(call.token_usage);
  const tokens: TokenState = (agent.tokens ??= { model: call.model, context: 0, at, totals: tally(), over100k: tally() });
  for (const key of Object.keys(counts) as (keyof Tally)[]) {
    tokens.totals[key] += counts[key];
    if (prompt > OVER) tokens.over100k[key] += counts[key];
  }
  // Calls may come out of order: the newest says the model and how full it is. A compaction's own call
  // reads the context it is about to replace, so it says neither.
  if (at < tokens.at || call.kind === "foreground_compaction") return;
  tokens.model = call.model;
  tokens.context = prompt;
  tokens.at = at;
}

/** An agent's `usage` as its fact has it: null until a model call has said its tokens. */
export const usageOf = (agent: AgentState): AgentFact["usage"] =>
  agent.tokens && { model: agent.tokens.model, context: agent.tokens.context, ...agent.tokens.totals, over100k: { ...agent.tokens.over100k }, at: iso(agent.tokens.at, agent.lastAt) };
