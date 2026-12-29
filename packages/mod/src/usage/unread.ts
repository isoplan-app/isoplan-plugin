// Which days a reader can't say all of: those of the files it couldn't read, and those it leaves out
// of the count for them. On any other day the count holds all its agent did.

import type { AgentUsage, Day, Span } from "./types.js";

/** Takes the days from `stopped` on out of `days`, and gives the days that aren't known in full then: those, and the ones of the `files` it couldn't read. */
export function takeOutFrom(stopped: Day, days: AgentUsage["days"], files: Span[]): Span[] {
  const unread = unreadOf(files, days, (day) => day >= stopped);
  for (const day of Object.keys(days)) if (day >= stopped) delete days[day];
  return unread;
}

/** The days that aren't known in full: those of the `files` that couldn't be read, and those of `days` the count leaves out for them. */
export function unreadOf(files: Span[], days: AgentUsage["days"], isLeftOut: (day: Day) => boolean): Span[] {
  const unread = files.map(({ from, to }) => ({ from, to: to < from ? from : to }));
  for (const day of Object.keys(days)) if (isLeftOut(day) && !unread.some((s) => includes(s, day))) unread.push({ from: day, to: day });
  return unread;
}

export const includes = ({ from, to }: Span, day: Day): boolean => from <= day && day <= to;
