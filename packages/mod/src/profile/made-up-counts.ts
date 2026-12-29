// Made-up counts for the profile's tests: files as src/usage writes them.

import type { AgentDay, AgentDayDetail, CountedAgent, Day, HistoryFile, TotalsFile } from "../usage/types.js";

export type MadeUp = Partial<Record<CountedAgent, { from: Day; days: Record<Day, Partial<AgentDay & AgentDayDetail>> }>>;

/** totals.json and history.json for `made`, counted at `countedAt`. */
export function madeUpCounts(made: MadeUp, countedAt: Date): { totals: TotalsFile; history: HistoryFile } {
  const totals: TotalsFile = { v: 1, countedAt: countedAt.toISOString(), completeFrom: {}, unreadable: [], days: {} };
  const history: HistoryFile = { v: 1, agents: {} };
  for (const [agent, { from, days }] of Object.entries(made) as [CountedAgent, NonNullable<MadeUp[CountedAgent]>][]) {
    totals.completeFrom[agent] = from;
    const usage = (history.agents[agent] = { completeFrom: from, readable: true, days: {}, state: {} } as HistoryFile["agents"][CountedAgent] & object);
    for (const [day, given] of Object.entries(days)) {
      const d = { started: 1, active: 1, subagents: 0, tokens: {}, skills: {}, repos: {}, unplaced: 0, conflicts: 0, ...given };
      usage.days[day] = d;
      const sum = (totals.days[day] ??= { agents: {}, skills: 0, unplaced: 0, conflicts: 0 });
      sum.agents[agent] = { started: d.started, active: d.active, subagents: d.subagents, tokens: d.tokens };
      sum.skills += Object.values(d.skills).reduce((a, b) => a + b, 0);
      sum.unplaced += d.unplaced;
      sum.conflicts += d.conflicts;
    }
  }
  return { totals, history };
}

/** The days from `first`, `n` of them. */
export const daysFrom = (first: Day, n: number): Day[] => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${first}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10));
