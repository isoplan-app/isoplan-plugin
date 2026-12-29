// What may be sent, made from what the readers know (Contract D, section 3). Every field is copied by
// name, as a day, a count or a model name in a known shape, so nothing else a reader kept (a repo's
// or a skill's name, a path, a read position) can come along.

import { isDay } from "./day.js";
import { OTHER, type ModelNames } from "./model-names.js";
import { AGENTS, type AgentDay, type AgentUsage, type CountedAgent, type Tokens, type TotalsFile } from "./types.js";

// The most models Contract D takes for one agent's day; the least used go together as "other".
const MAX_MODELS = 20;

/**
 * The totals of `agents` as they stand at `countedAt`: for each, the days from its `completeFrom` on.
 * `failed` are the agents whose reader gave nothing this time: their earlier days stand, and they are
 * said to be unreadable.
 */
export function totalsOf(agents: Partial<Record<CountedAgent, AgentUsage>>, failed: readonly CountedAgent[], countedAt: Date, names: ModelNames): TotalsFile {
  const totals: TotalsFile = { v: 1, countedAt: countedAt.toISOString(), completeFrom: {}, unreadable: [], days: {} };
  for (const agent of AGENTS) {
    const usage = agents[agent];
    if (failed.includes(agent) || usage?.readable === false) totals.unreadable.push(agent);
    if (!usage || !isDay(usage.completeFrom)) continue;
    totals.completeFrom[agent] = usage.completeFrom;
    for (const day of Object.keys(usage.days).sort()) {
      if (!isDay(day) || day < usage.completeFrom) continue;
      const known = usage.days[day]!;
      const total = (totals.days[day] ??= { agents: {}, skills: 0, unplaced: 0, conflicts: 0 });
      total.agents[agent] = { started: count(known.started), active: count(known.active), subagents: count(known.subagents), tokens: byModel(known.tokens, names) };
      total.skills += Object.values(known.skills).reduce((sum, n) => sum + count(n), 0);
      total.unplaced += count(known.unplaced);
      total.conflicts += count(known.conflicts);
    }
  }
  return totals;
}

const count = (n: unknown): number => (Number.isSafeInteger(n) && (n as number) > 0 ? (n as number) : 0);

/** Tokens under the names that may be sent, at most MAX_MODELS of them. */
export function byModel(tokens: AgentDay["tokens"], names: ModelNames): AgentDay["tokens"] {
  const out: Record<string, Tokens> = {};
  const add = (name: string, t: Tokens) => {
    const sum = (out[name] ??= { written: 0, newRead: 0, reRead: 0 });
    sum.written += count(t.written);
    sum.newRead += count(t.newRead);
    sum.reRead += count(t.reRead);
  };
  for (const [written, t] of Object.entries(tokens)) add(written === OTHER ? OTHER : names(written), t);
  const least = Object.keys(out).filter((n) => n !== OTHER).sort((a, b) => out[b]!.written - out[a]!.written).slice(MAX_MODELS - 1);
  for (const name of least) {
    add(OTHER, out[name]!);
    delete out[name];
  }
  return out;
}
