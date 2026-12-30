// Whether lines are part of a secret whose beginning, or name, isn't among them (isoplan-app#490). Only the
// lines where two changes touch are sent, and a key that was replaced differs from the one before in its
// middle, or under the line that names it: alone, those lines match no pattern. So whole texts are looked
// through, for any secret that runs into the lines.

import { UNREADABLE, type Pattern } from "../runner/scan.js";
import { linesOf } from "./lines-at-places.js";
import { gapsOf, type Place } from "./lines-touch.js";

/** A text, and where in it the lines are, from one character to another. */
export interface Around {
  text: string;
  at: [from: number, to: number][];
}

/** `places` by the lines of `text`. */
export function around(text: string, places: readonly Place[]): Around {
  const starts = [0];
  for (const line of linesOf(text)) starts.push(starts.at(-1)! + line.length);
  return { text, at: places.map(gapsOf).map(([first, last]) => [starts[first] ?? text.length, starts[last] ?? text.length]) };
}

/** A key in PEM's form: its pattern matches the first line, and all to the last is the secret. */
const PEM_BEGINS = /-----BEGIN [^\n]*$/;
const PEM_ENDS = /-----END [^\n]*/g;

/** The name of a pattern whose match runs into the lines of any of `texts`; null when none does, and UNREADABLE when `patterns` is null. */
export function secretNear(texts: readonly Around[], patterns: Pattern[] | null): string | null {
  if (!patterns) return UNREADABLE;
  for (const { text, at } of texts) {
    for (const { name, regex } of patterns) {
      for (const match of text.matchAll(new RegExp(regex.source, `${regex.flags.replace("g", "")}g`))) {
        let end = match.index + match[0].length;
        if (PEM_BEGINS.test(match[0])) {
          PEM_ENDS.lastIndex = end;
          const last = PEM_ENDS.exec(text);
          end = last ? last.index + last[0].length : text.length;
        }
        if (at.some(([from, to]) => match.index < to && from < end)) return name;
      }
    }
  }
  return null;
}
