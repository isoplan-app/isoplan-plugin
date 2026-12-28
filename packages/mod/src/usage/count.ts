// One count of a person's own usage (isoplan-app#531): each agent's reader is given what it knew last
// time, and what they know now is written to history.json and totals.json (files.ts). Nothing is sent
// from here. A lock beside the files keeps two counts from running at once, since both would read on
// from the same place and the slower one's file would win.
//
// A reader that fails costs only its own new numbers: what it knew stays, and the totals say its
// agent couldn't be read.
//
// A count out of time writes the history alone: the next goes on from there, however long the first
// takes in all, and until one gets to the end the totals stay as they were.

import path from "node:path";
import { alive, releaseLock, takeLock } from "../wake/lock.js";
import { emptiedDays } from "./emptied-days.js";
import { readHistory, writeHistory, writeUsage } from "./files.js";
import type { ModelNames } from "./model-names.js";
import { totalsOf } from "./totals.js";
import { AGENTS, type CountedAgent, type UsageReader } from "./types.js";

// A lock older than this is a count's that died, its pid since given to another process.
const LOCK_FRESH_MS = 3600000;

export interface CountOptions {
  /** Where history.json, totals.json and the lock are. */
  folder: string;
  /** An agent with none isn't counted here: what was counted of it before goes. */
  readers: Partial<Record<CountedAgent, UsageReader>>;
  names: ModelNames;
  now?: () => Date;
  log: (line: string) => void;
  /** Asked before what was counted is written, since counting may have been stopped meanwhile. */
  stopped?: () => Promise<boolean>;
  /** Whether it has used up its time. */
  outOfTime?: () => boolean;
}

const counting = new Set<string>();

/** Counts once: `counted`, `already-counting` when another count holds the lock, `cut-short` when it ran out of time, or `stopped` when counting was stopped meanwhile, and nothing was written. */
export async function countUsage({ folder, readers, names, now = () => new Date(), log, stopped = async () => false, outOfTime = () => false }: CountOptions): Promise<"counted" | "already-counting" | "cut-short" | "stopped"> {
  const lock = path.join(folder, "count.lock");
  // takeLock lets a pid take its own lock again, so this process keeps its own counts apart here.
  if (counting.has(lock)) return "already-counting";
  counting.add(lock);
  try {
    if (!(await takeLock(lock, process.pid, alive, false, Date.now(), { freshMs: LOCK_FRESH_MS }))) return "already-counting";
    try {
      const history = await readHistory(folder, log);
      const failed: CountedAgent[] = [];
      const at = now();
      let isCut = false;
      const isOver = () => (isCut ||= outOfTime());
      for (const agent of AGENTS) {
        if (isCut) break;
        const read = readers[agent];
        const previous = history.agents[agent];
        if (!read) {
          if (previous) history.agents[agent] = { completeFrom: null, readable: true, days: {}, ...emptiedDays(previous, {}), state: null };
          continue;
        }
        try {
          // A copy, so a reader that fails halfway leaves what it knew as it was.
          const usage = await read({ now: at, previous: structuredClone(previous), log, outOfTime: isOver });
          history.agents[agent] = { ...usage, ...emptiedDays(previous, usage.days) };
        } catch (err) {
          // The error's text may name a file, so only its code is logged.
          log(`couldn't count ${agent} this time (${(err as NodeJS.ErrnoException).code ?? (err as Error).name}); its earlier numbers stay`);
          failed.push(agent);
        }
      }
      if (await stopped()) return "stopped";
      if (isCut) {
        await writeHistory(folder, history);
        return "cut-short";
      }
      if (failed.length) history.failed = failed;
      else delete history.failed;
      await writeUsage(folder, history, totalsOf(history.agents, failed, at, names));
      return "counted";
    } finally {
      await releaseLock(lock, process.pid).catch(() => {});
    }
  } finally {
    counting.delete(lock);
  }
}
