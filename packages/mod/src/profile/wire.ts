// What passes between this computer and Isoplan accounts once connected: Contract D section 3, in
// isoplan-app's docs/contracts/profile-api.md. A field added here is something more that leaves the
// computer, so it goes into that contract and ADR 0004 first.

import type { CountedAgent, Day } from "../usage/types.js";

export interface DayTotals {
  day: Day;
  agents: Partial<Record<CountedAgent, { started: number; active: number; subagents: number; tokens: { model: string; written: number; newRead: number; reRead: number }[] }>>;
  counts: { skills?: number; unplaced?: number; handoversSent?: number; handoversTaken?: number; conflicts?: number };
  repos?: Record<string, number>;
  skills?: Record<string, number>;
}

export interface TotalsRequest {
  v: 1;
  today: Day;
  completeFrom: Partial<Record<CountedAgent | "handovers", Day>>;
  unreadable: CountedAgent[];
  ticksVersion?: number;
  days: DayTotals[];
}

/** The repos and skills the person chose to show, named by accounts. */
export interface Ticks {
  version: number;
  repos: string[];
  skills: string[];
}

export interface TotalsAnswer {
  on: boolean;
  ticks: Ticks;
  nextSeconds: number;
}

/** How often to send when accounts hasn't said. */
export const NEXT_SECONDS = 3600;

/** Accounts' wait, within what the contract allows. */
export const waitOf = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? Math.min(86400, Math.max(60, Math.round(value))) : NEXT_SECONDS);

const strings = (value: unknown): string[] | null => (Array.isArray(value) ? value.filter((v) => typeof v === "string") : null);

/** The ticks in `value`, or null when it holds none. A repo that isn't GitHub's is left out: only those can be ticked. */
export function readTicks(value: unknown): Ticks | null {
  const t = (value ?? {}) as Record<string, unknown>;
  const [repos, skills] = [strings(t.repos), strings(t.skills)];
  if (!Number.isSafeInteger(t.version) || !repos || !skills) return null;
  return { version: t.version as number, repos: repos.filter((r) => /^github\.com\/[^/\s]+\/[^/\s]+$/i.test(r)), skills: skills.filter((s) => s !== "") };
}

/** The answer, or null when it isn't one. */
export function readAnswer(body: Record<string, unknown>): TotalsAnswer | null {
  const ticks = readTicks(body.ticks);
  return typeof body.on === "boolean" && ticks ? { on: body.on, ticks, nextSeconds: waitOf(body.nextSeconds) } : null;
}
