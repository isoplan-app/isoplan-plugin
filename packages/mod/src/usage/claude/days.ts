// The days a state adds up to: each conversation once, however many files it was continued in.

import type { ModelNames } from "../model-names.js";
import { byModel } from "../totals.js";
import type { AgentDay, AgentDayDetail, AgentUsage, Day } from "../types.js";
import type { ClaudeState, PastDay, SessionDay, SessionState, TokenCounts } from "./state.js";

const emptyDay = (): PastDay => ({ started: 0, active: 0, subagents: 0, tokens: {}, skills: {}, repos: {}, unplaced: 0, conflicts: 0 });

/** The sessions' ids, those of one conversation together. */
export function conversations(sessions: Record<string, SessionState>): string[][] {
  const group = new Map<string, string[]>();
  for (const id of Object.keys(sessions)) group.set(id, [id]);
  for (const [id, s] of Object.entries(sessions)) {
    for (const other of s.sameAs ?? []) {
      const [a, b] = [group.get(id)!, group.get(other)];
      if (!b || a === b) continue;
      a.push(...b);
      for (const member of b) group.set(member, a);
    }
  }
  return [...new Set(group.values())];
}

/** Adds one conversation's share to `days`. */
export function addConversation(days: Record<Day, PastDay>, all: readonly SessionState[]): void {
  const parts = all.filter((s) => !s.own);
  const on = (day: Day) => (days[day] ??= emptyDay());
  for (const s of parts) for (const [day, d] of Object.entries(s.days)) if (d.tokens) addTokens(on(day).tokens, d.tokens);
  // A script's run is no session: it adds its tokens and nothing else.
  if (!parts.some((s) => s.person || s.driven)) return;

  const eachDay = function* (): Generator<[Day, SessionDay]> {
    for (const s of parts) yield* Object.entries(s.days);
  };
  const started = earliest([...eachDay()].filter(([, d]) => d.started).map(([day]) => day));
  if (started) on(started).started++;
  for (const day of new Set([...eachDay()].filter(([, d]) => d.replied).map(([day]) => day))) on(day).active++;
  for (const [day, d] of eachDay()) {
    if (d.subagents) on(day).subagents += d.subagents;
    if (d.conflicts) on(day).conflicts += d.conflicts;
    if (d.skills) addCounts(on(day).skills, d.skills);
  }
  const repos: Record<string, Day> = {};
  for (const s of parts) for (const [repo, day] of Object.entries(s.repos ?? {})) if (!repos[repo] || day < repos[repo]) repos[repo] = day;
  for (const [repo, day] of Object.entries(repos)) addCounts(on(day).repos, { [repo]: 1 });
  // Its repo is unknown only while no edit of it could be placed.
  const lost = earliest(parts.flatMap((s) => s.unplaced ?? []));
  if (lost && !Object.keys(repos).length) on(lost).unplaced++;
}

/** Every day the state knows, with the models under the names that may be sent. */
export function daysOf(state: ClaudeState, names: ModelNames): AgentUsage["days"] {
  const days: Record<Day, PastDay> = structuredClone(state.past);
  for (const ids of conversations(state.sessions)) addConversation(days, ids.map((id) => state.sessions[id]!));
  return Object.fromEntries(
    Object.keys(days)
      .sort()
      .map((day): [Day, AgentDay & AgentDayDetail] => {
        const { tokens, ...rest } = days[day]!;
        const written = Object.fromEntries(Object.entries(tokens).map(([model, [w, n, r]]) => [model, { written: w, newRead: n, reRead: r }]));
        return [day, { ...rest, tokens: byModel(written, names) }];
      }),
  );
}

const earliest = (days: readonly Day[]): Day | undefined => [...days].sort()[0];

function addTokens(sum: Record<string, TokenCounts>, tokens: Record<string, TokenCounts>): void {
  for (const [model, counts] of Object.entries(tokens)) {
    const to = (sum[model] ??= [0, 0, 0]);
    counts.forEach((n, i) => (to[i] = to[i]! + n));
  }
}

function addCounts(sum: Record<string, number>, counts: Record<string, number>): void {
  for (const [key, n] of Object.entries(counts)) sum[key] = (Object.hasOwn(sum, key) ? sum[key]! : 0) + n;
}
