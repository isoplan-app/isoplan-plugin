// Days as the counter names them: `YYYY-MM-DD` in this computer's time zone. A day once stored is
// never worked out again, so a computer that changes its time zone keeps the days it has.

import type { Day } from "./types.js";

/** The day it is here at `at`. */
export function localDay(at: number | Date): Day {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** `days` days before `day` (after it, when negative). */
export function daysBefore(day: Day, days: number): Day {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}

export const isDay = (v: unknown): v is Day => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
