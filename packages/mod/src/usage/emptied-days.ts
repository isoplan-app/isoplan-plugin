// Which days a count leaves with nothing though they had something once (AgentUsage's `emptied`): a day
// is only ever replaced at accounts, never taken away by being left out.

import type { AgentUsage, Day } from "./types.js";

/**
 * The days `previous` held as complete, or had emptied before, that aren't in `days` now; no field
 * when there are none. Where a line can't be read, days are only missing for now: they leave the
 * list as they come back, and nothing is sent of an agent that can't be read.
 */
export function emptiedDays(previous: AgentUsage | undefined, days: AgentUsage["days"]): Pick<AgentUsage, "emptied"> {
  const from = previous?.completeFrom ?? null;
  const held = from === null ? [] : Object.keys(previous!.days).filter((day) => day >= from);
  const emptied: Day[] = [...new Set([...(previous?.emptied ?? []), ...held])].filter((day) => !Object.hasOwn(days, day)).sort();
  return emptied.length ? { emptied } : {};
}
