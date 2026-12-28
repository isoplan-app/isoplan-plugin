// Reading values out of a line whose shape is Codex's, not ours.

import { localDay } from "../day.js";
import type { Day } from "../types.js";

export type Fields = Record<string, unknown>;

export const fields = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {});

export const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/** One line of a session file. */
export interface Entry {
  type: string;
  payload: Fields;
  ordinal: number | null;
  /** This computer's day when it was written; null when it says no usable time. */
  day: Day | null;
}

export function entryOf(line: unknown): Entry {
  const { type, payload, ordinal, timestamp } = fields(line);
  return { type: text(type) ?? "", payload: fields(payload), ordinal: typeof ordinal === "number" ? ordinal : null, day: dayOf(timestamp) };
}

/** The day in this computer's time zone of a time Codex wrote, which is in UTC. */
export function dayOf(time: unknown): Day | null {
  const at = typeof time === "string" ? Date.parse(time) : NaN;
  return Number.isNaN(at) ? null : localDay(at);
}

/** A file in a shape this reader doesn't know: its count would be a guess, so it isn't counted. */
export class UnknownShape extends Error {}

/** A file that is broken: cut off, or with a line that isn't JSON. */
export class Damaged extends Error {}
