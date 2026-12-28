// Makes the requests that send a person's totals (Contract D section 3) from what was counted, what
// accounts has ticked and what it accepted before. Pure, and the one place that decides what leaves
// the computer (isoplan-app ADR 0004, "A person's own usage totals"): every field is copied by name,
// so something new in totals.json or history.json is never sent by itself, and a repo's or skill's
// name is always the one accounts sent, never the one found here.
//
// What this computer can't know is left out, never sent as zero: accounts keeps what it had then. So
// a day it emptied since (usage/emptied-days.ts) is sent with zeros, which alone corrects it there.

import { createHash } from "node:crypto";
import { daysBefore, isDay } from "../usage/day.js";
import { OTHER } from "../usage/model-names.js";
import { byModel } from "../usage/totals.js";
import { AGENTS, type AgentDay, type CountedAgent, type Day, type HistoryFile, type TotalsFile } from "../usage/types.js";
import { includes } from "../usage/unread.js";
import { handoversByDay, type HandoversFile } from "./handovers.js";
import type { Sent } from "./sent-file.js";
import type { DayTotals, Ticks, TotalsRequest } from "./wire.js";

export interface Counted {
  today: Day;
  /** Null when nothing was counted today: then no day is claimed to be complete, and none is sent. */
  totals: TotalsFile | null;
  /** Where a day in `totals` isn't in it, as after it was damaged, nothing is said about that day's repos and skills. */
  history: HistoryFile;
  handovers: HandoversFile | null;
  /** Whether this computer is connected to an office: without one there are no handovers or conflict notes to count. */
  hasOffice: boolean;
}

export interface BuiltRequest {
  body: TotalsRequest;
  /** What to remember for each of its days once accounts has accepted it. */
  digests: Record<Day, string>;
}

const MAX_DAYS = 31;
/** The days up to today that a profile's page counts repos and skills over. */
const SHOWN_DAYS = 30;
/** An agent's day with nothing on it. */
const NOTHING = { started: 0, active: 0, subagents: 0, tokens: [] };
/** Under the contract's 1 MiB, with room for the fields around the days. */
const MAX_DAYS_BYTES = 900_000;

const count = (n: unknown): number => (Number.isSafeInteger(n) && (n as number) >= 0 ? (n as number) : 0);
const sum = (numbers: number[]) => count(numbers.reduce((a, b) => a + b, 0));

/** The request that only asks for the answer. When `sent` shows nothing is left to send, it says too that every day is complete, and that the ticks are done unless a day the page shows couldn't be read. */
export function buildAsk(counted: Counted, sent: Sent): TotalsRequest {
  const done = sent.ticks && !buildRequests(counted, sent.ticks, sent).length;
  return { ...frame(counted, !!done), ...(done && isShownKnown(counted) && { ticksVersion: sent.ticks!.version }), days: [] };
}

/**
 * The requests for the days accounts doesn't have as they are now, in day order; none when it has
 * them all. With new ticks that is every day. The last request alone says from when every day is
 * complete, and that those ticks are done, since accounts has them all only then: a pass that breaks
 * off never makes a day it didn't send look empty. Accounts takes no day from before the one it says
 * so of an agent, so with such a day in the last part, an emptied one, a request with no days says it.
 */
export function buildRequests(counted: Counted, ticks: Ticks, sent: Sent): BuiltRequest[] {
  const parts: { days: DayTotals[]; digests: Record<Day, string>; bytes: number }[] = [];
  const days = daysOf(counted, ticks);
  for (const day of days) {
    const text = JSON.stringify(day);
    const digest = createHash("sha256").update(`${ticks.version} ${text}`).digest("base64url").slice(0, 22);
    if (Object.hasOwn(sent.days, day.day) && sent.days[day.day] === digest) continue;
    const bytes = Buffer.byteLength(text) + 1;
    let part = parts.at(-1);
    if (!part || part.days.length === MAX_DAYS || part.bytes + bytes > MAX_DAYS_BYTES) parts.push((part = { days: [], digests: {}, bytes: 0 }));
    part.days.push(day);
    part.digests[day.day] = digest;
    part.bytes += bytes;
  }
  // The ticks are done once their counts are in, which can't be said while a day's names aren't known
  // yet. A day an agent couldn't be read on may never be known, so it is waited for only while the page
  // shows it: until then, a repo or a skill used on that day alone would be said to have no use.
  const isKnown = knownDays(counted);
  const named = !!counted.totals && isShownKnown(counted) && days.every((d) => d.repos || !isKnown(d.day));
  const completeFrom = completeFromOf(counted);
  const hasEarlier = parts.at(-1)?.days.some((d) => AGENTS.some((a) => d.agents[a] && completeFrom[a] && d.day < completeFrom[a]));
  if (hasEarlier || (!parts.length && counted.totals && sent.ticks?.version !== ticks.version)) parts.push({ days: [], digests: {}, bytes: 0 });
  return parts.map(({ days, digests }, i) => {
    const last = i === parts.length - 1;
    return { body: { ...frame(counted, last), ...(named && last && { ticksVersion: ticks.version }), days }, digests };
  });
}

/** What every request says; `all`: accounts has every day once it has taken this one. */
function frame(counted: Counted, all: boolean): Omit<TotalsRequest, "days" | "ticksVersion"> {
  return { v: 1, today: counted.today, completeFrom: all ? completeFromOf(counted) : {}, unreadable: AGENTS.filter((a) => counted.totals?.unreadable.includes(a)) };
}

function completeFromOf({ today, totals, handovers, hasOffice }: Counted): TotalsRequest["completeFrom"] {
  const completeFrom: TotalsRequest["completeFrom"] = {};
  for (const agent of AGENTS) {
    const from = totals?.completeFrom[agent];
    if (from && isDay(from) && from <= today) completeFrom[agent] = from;
  }
  if (totals && handovers && hasOffice && handovers.since <= today) completeFrom.handovers = handovers.since;
  return completeFrom;
}

/**
 * Whether all the work of a day could be counted: false where an agent has something its reader couldn't
 * count, which one that can be read may have too, in older files. Where the reader of one that can't be
 * read failed, or didn't say, that may be any day after the last one held of that agent.
 */
function knownDays({ totals, history }: Counted): (day: Day) => boolean {
  const held = Object.entries(totals?.days ?? {}).filter(([day]) => isDay(day)).sort(([a], [b]) => (a < b ? -1 : 1));
  const agents = AGENTS.map((a) => {
    const unread = history.agents[a]?.unread;
    return { unread: unread ?? [], isTold: !totals?.unreadable.includes(a) || (!!unread && !history.failed?.includes(a)), last: held.findLast(([, d]) => d.agents[a])?.[0] };
  });
  return (day) => agents.every(({ unread, isTold, last }) => !unread.some((s) => includes(s, day)) && (isTold || (last !== undefined && day <= last)));
}

/** Whether all the work of every day the page shows could be counted. */
function isShownKnown(counted: Counted): boolean {
  return Array.from({ length: SHOWN_DAYS }, (_, i) => daysBefore(counted.today, i)).every(knownDays(counted));
}

/** Every day this computer holds and may send, first to last, with those it holds no longer. */
function daysOf(counted: Counted, ticks: Ticks): DayTotals[] {
  const { today, totals, history, handovers, hasOffice } = counted;
  if (!totals) return [];
  const completeFrom = completeFromOf(counted);
  const passed = completeFrom.handovers && handovers ? handoversByDay(handovers) : null;
  const repos = matcher(ticks.repos);
  const skills = matcher(ticks.skills);
  const emptied = (agent: CountedAgent) => (totals.unreadable.includes(agent) ? [] : (history.agents[agent]?.emptied ?? []));
  const isKnown = knownDays(counted);
  const days: DayTotals[] = [];
  for (const day of [...new Set([...Object.keys(totals.days), ...(passed?.keys() ?? []), ...AGENTS.flatMap(emptied)])].sort()) {
    if (!isDay(day) || day > today) continue;
    const held = Object.hasOwn(totals.days, day) ? totals.days[day] : undefined;
    const agents: DayTotals["agents"] = {};
    for (const agent of AGENTS) {
      const of = held?.agents[agent];
      if (of && completeFrom[agent] && day >= completeFrom[agent]) agents[agent] = agentTotals(of);
      else if (!of && emptied(agent).includes(day)) agents[agent] = NOTHING;
    }
    const handed = passed?.get(day);
    if (!Object.keys(agents).length && !handed) continue;
    const known = isKnown(day);
    const details = known ? detailsOf(history, held?.agents ?? {}, day) : null;
    days.push({
      day,
      agents,
      counts: {
        ...(known && { skills: count(held?.skills), unplaced: count(held?.unplaced) }),
        ...(completeFrom.handovers && day >= completeFrom.handovers && { handoversSent: handed?.sent ?? 0, handoversTaken: handed?.taken ?? 0 }),
        ...(known && hasOffice && { conflicts: count(held?.conflicts) }),
      },
      ...(details && { repos: repos(details.map((d) => d.repos)), skills: skills(details.map((d) => d.skills)) }),
    });
  }
  return days;
}

/** What history.json says of each agent counted that day, or null when it lacks one, so its names aren't known. */
function detailsOf(history: HistoryFile, agents: Partial<Record<CountedAgent, AgentDay>>, day: Day) {
  const details = AGENTS.filter((a) => agents[a]).map((a) => history.agents[a]?.days[day]);
  return details.every((d) => d !== undefined) ? details : null;
}

// The count names only models it knows; a name of another shape can't be sent whatever totals.json says.
const sendable = (model: string) => (/^[a-z0-9][a-z0-9.-]{0,63}$/.test(model) ? model : OTHER);

function agentTotals(of: AgentDay): NonNullable<DayTotals["agents"][CountedAgent]> {
  return {
    started: count(of.started),
    active: count(of.active),
    subagents: count(of.subagents),
    tokens: Object.entries(byModel(of.tokens, sendable)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([model, t]) => ({ model, written: t.written, newRead: t.newRead, reRead: t.reRead })),
  };
}

/** Adds up the counts of the ticked `names`, found in any letter case and named as ticked. */
function matcher(names: string[]): (found: Record<string, number>[]) => Record<string, number> {
  const ticked = new Map<string, string>();
  for (const name of names) if (!ticked.has(name.toLowerCase())) ticked.set(name.toLowerCase(), name);
  return (found) => {
    const counts = new Map<string, number>();
    for (const [name, n] of found.flatMap((f) => Object.entries(f))) {
      const as = ticked.get(name.toLowerCase());
      if (as !== undefined && count(n)) counts.set(as, sum([counts.get(as) ?? 0, n]));
    }
    return Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)));
  };
}
