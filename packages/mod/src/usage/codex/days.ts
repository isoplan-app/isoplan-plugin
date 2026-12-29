// Every file's count added up into days. A session is its lead's thread and the threads of its subagents, however deep:
// it is active on a day when any of them replied, and changes a repo once, on the first day any of them did.
// Models stay as Codex names them: which names may be sent is decided where the totals are made (totals.ts).

import type { AgentUsage, Day } from "../types.js";
import { addTokens } from "./replies.js";
import { earlier } from "./read-file.js";
import type { FileCount } from "./state.js";

export function daysOf(counts: FileCount[]): AgentUsage["days"] {
  const days: AgentUsage["days"] = {};
  const on = (day: Day) => (days[day] ??= { started: 0, active: 0, subagents: 0, tokens: {}, skills: {}, repos: {}, unplaced: 0, conflicts: 0 });

  for (const { replies } of counts) {
    for (const [day, byModel] of Object.entries(replies.tokens)) {
      for (const [model, tokens] of Object.entries(byModel)) addTokens(on(day).tokens, model, tokens);
    }
  }

  const threads = threadsOf(counts);
  for (const thread of threads.values()) {
    if (thread.kind === "subagent" && thread.replied.size && leadOf(thread, threads).isSession) on(thread.started).subagents++;
  }
  for (const session of sessionsOf(threads)) {
    if (!session.replied.size) continue;
    if (session.started) on(session.started).started++;
    for (const day of session.replied) on(day).active++;
    for (const [repo, day] of Object.entries(session.repos)) add(on(day).repos, repo, 1);
    // Its repo is unknown only while no file it changed could be placed.
    if (session.unplaced && !Object.keys(session.repos).length) on(session.unplaced).unplaced++;
    for (const [day, used] of Object.entries(session.skills)) for (const [name, times] of Object.entries(used)) add(on(day).skills, name, times);
    for (const [day, notes] of session.conflicts) on(day).conflicts += notes;
  }
  return Object.fromEntries(Object.entries(days).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The days of several CODEX_HOMEs in one: a session is in one of them only. */
export function addedUp(homes: AgentUsage["days"][]): AgentUsage["days"] {
  if (homes.length === 1) return homes[0]!;
  const days: AgentUsage["days"] = {};
  for (const [day, { tokens, skills, repos, ...numbers }] of homes.flatMap((of) => Object.entries(of)).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const to = (days[day] ??= { started: 0, active: 0, subagents: 0, tokens: {}, skills: {}, repos: {}, unplaced: 0, conflicts: 0 });
    for (const key of ["started", "active", "subagents", "unplaced", "conflicts"] as const) to[key] += numbers[key];
    for (const [model, used] of Object.entries(tokens)) addTokens(to.tokens, model, used);
    for (const [name, times] of Object.entries(skills)) add(to.skills, name, times);
    for (const [repo, sessions] of Object.entries(repos)) add(to.repos, repo, sessions);
  }
  return days;
}

interface Thread extends Pick<FileCount, "id" | "kind" | "root" | "parent" | "byScript" | "started" | "repos" | "unplaced"> {
  replied: Set<Day>;
  skills: [Day, Record<string, number>][];
  conflicts: [Day, number][];
}

// A reverted thread has two files; its count is the two together.
function threadsOf(counts: FileCount[]): Map<string, Thread> {
  const threads = new Map<string, Thread>();
  for (const { replies, skills, conflicts, repos, ...count } of [...counts].sort((a, b) => (a.started < b.started ? -1 : 1))) {
    let thread = threads.get(count.id);
    if (!thread) threads.set(count.id, (thread = { ...count, unplaced: null, repos: {}, replied: new Set(), skills: [], conflicts: [] }));
    join(thread, { repos, unplaced: count.unplaced, replied: replies.days });
    thread.skills.push(...Object.entries(skills));
    thread.conflicts.push(...Object.entries(conflicts ?? {}));
  }
  return threads;
}

interface Session extends Pick<Thread, "repos" | "unplaced" | "replied" | "conflicts"> {
  /** Null when the lead's own file isn't there to say. */
  started: Day | null;
  skills: Record<Day, Record<string, number>>;
}

/** Each session with what its subagents did. One whose own file is gone, or was never there, still has its subagents'. */
function sessionsOf(threads: Map<string, Thread>): Session[] {
  const sessions = new Map<string, Session>();
  for (const thread of threads.values()) {
    if (thread.kind !== "session" && thread.kind !== "subagent") continue;
    const lead = leadOf(thread, threads);
    if (!lead.isSession) continue;
    let session = sessions.get(lead.id);
    if (!session) {
      sessions.set(lead.id, (session = { started: threads.get(lead.id)?.started ?? null, repos: {}, unplaced: null, replied: new Set(), skills: {}, conflicts: [] }));
    }
    join(session, { ...thread, replied: [...thread.replied] });
    session.conflicts.push(...thread.conflicts);
    if (thread.kind === "session") for (const [day, used] of thread.skills) for (const [name, times] of Object.entries(used)) add((session.skills[day] ??= {}), name, times);
  }
  return [...sessions.values()];
}

// The thread at the top of a subagent's session, and whether that is a session: not a script's run, nor one of Codex's
// own. With no file of the lead's, the subagent's own says whether a script ran it.
function leadOf(thread: Thread, threads: Map<string, Thread>): { id: string; isSession: boolean } {
  let at = thread;
  for (const seen = new Set([thread.id]); at.kind === "subagent"; seen.add(at.id)) {
    const id = at.root ?? at.parent;
    const above = id && !seen.has(id) ? threads.get(id) : undefined;
    if (!above) return { id: id ?? at.id, isSession: !at.byScript };
    at = above;
  }
  return { id: at.id, isSession: at.kind === "session" };
}

function join(into: Pick<Thread, "repos" | "unplaced" | "replied">, from: { repos: Record<string, Day>; unplaced: Day | null; replied: Day[] }): void {
  for (const day of from.replied) into.replied.add(day);
  for (const [repo, day] of Object.entries(from.repos)) into.repos[repo] = earlier(into.repos[repo] ?? null, day);
  if (from.unplaced) into.unplaced = earlier(into.unplaced, from.unplaced);
}

// By own property: a skill may be called "constructor".
const add = (counts: Record<string, number>, name: string, times: number): void => {
  counts[name] = (Object.hasOwn(counts, name) ? counts[name]! : 0) + times;
};
