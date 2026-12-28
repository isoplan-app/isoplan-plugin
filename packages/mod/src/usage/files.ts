// The counter's two files, in the folder it is given (`<claude dir>/isoplan/profile` in the app):
//
// - history.json: what each reader knows and where it is in its files, names of repos and skills
//   included, so it is for its user only. Never sent, never logged.
// - totals.json: what may be sent, made from history.json (totals.ts) and never read back by the counter.
//
// Each is written whole through a temporary file. A history that can't be read as one is set aside as
// history.damaged.json, replacing one set aside earlier, and the count starts again from the agents'
// own files.

import fs from "node:fs/promises";
import path from "node:path";
import { writeWhole } from "../profile/whole-file.js";
import { isDay } from "./day.js";
import { AGENTS, type AgentUsage, type HistoryFile, type TotalsFile } from "./types.js";

export const totalsPath = (folder: string) => path.join(folder, "totals.json");
export const historyPath = (folder: string) => path.join(folder, "history.json");

/** The history kept in `folder`; an empty one when there is none, or it is damaged. It throws when the file is there and can't be opened. */
export async function readHistory(folder: string, log: (line: string) => void): Promise<HistoryFile> {
  const history = await readWhole(historyPath(folder), isHistory, log);
  return history ?? { v: 1, agents: {} };
}

/** The totals kept in `folder`, or null when there are none, or they are damaged: the next count writes them again. */
export const readTotals = (folder: string, log: (line: string) => void): Promise<TotalsFile | null> => readWhole(totalsPath(folder), isTotals, log);

/** Writes both, the history first: totals are always made from it, so a stop in between loses nothing. */
export async function writeUsage(folder: string, history: HistoryFile, totals: TotalsFile): Promise<void> {
  await writeHistory(folder, history);
  await writeWhole(totalsPath(folder), totals);
}

/** The history alone, for a count that didn't get to the end. */
export const writeHistory = (folder: string, history: HistoryFile): Promise<void> => writeWhole(historyPath(folder), history);

async function readWhole<T>(file: string, is: (v: unknown) => v is T, log: (line: string) => void): Promise<T | null> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  let value: unknown = null;
  try {
    value = JSON.parse(text);
  } catch {
    // Not JSON: damaged, as below.
  }
  if (is(value)) return value;
  log(`${path.basename(file)} is damaged, so it is set aside`);
  await fs.rename(file, file.replace(/\.json$/, ".damaged.json"));
  return null;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const areCounts = (v: unknown): boolean => isObject(v) && Object.values(v).every(isCount);

const areAgents = (v: unknown): boolean => Array.isArray(v) && v.every((a) => AGENTS.includes(a));

const isAgentDay = (v: unknown): boolean =>
  isObject(v) &&
  [v.started, v.active, v.subagents].every(isCount) &&
  isObject(v.tokens) &&
  Object.values(v.tokens).every((t) => isObject(t) && [t.written, t.newRead, t.reRead].every(isCount));

const isAgentUsage = (v: unknown): v is AgentUsage =>
  isObject(v) &&
  (v.completeFrom === null || isDay(v.completeFrom)) &&
  typeof v.readable === "boolean" &&
  (v.unread === undefined || (Array.isArray(v.unread) && v.unread.every((s) => isObject(s) && isDay(s.from) && isDay(s.to)))) &&
  (v.emptied === undefined || (Array.isArray(v.emptied) && v.emptied.every(isDay))) &&
  isObject(v.days) &&
  Object.entries(v.days).every(([day, d]) => isDay(day) && isAgentDay(d) && isObject(d) && areCounts(d.skills) && areCounts(d.repos) && isCount(d.unplaced) && isCount(d.conflicts));

export const isHistory = (v: unknown): v is HistoryFile => isObject(v) && v.v === 1 && isObject(v.agents) && Object.values(v.agents).every(isAgentUsage) && (v.failed === undefined || areAgents(v.failed));

const isTotals = (v: unknown): v is TotalsFile =>
  isObject(v) &&
  v.v === 1 &&
  typeof v.countedAt === "string" &&
  isObject(v.completeFrom) &&
  Object.values(v.completeFrom).every(isDay) &&
  areAgents(v.unreadable) &&
  isObject(v.days) &&
  Object.entries(v.days).every(([day, d]) => isDay(day) && isObject(d) && isObject(d.agents) && Object.values(d.agents).every(isAgentDay) && [d.skills, d.unplaced, d.conflicts].every(isCount));
