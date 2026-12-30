// The lines a file has at places of an earlier version, and the version with other lines put there.

import type { ConflictPlace } from "@isoplan/protocol";
import { gapsOf, placeAt, touch, type Place } from "./lines-touch.js";

/** A text's lines, each with its own ending; the last may have none. Only a line feed ends one, as for git. */
export const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/**
 * What a file holds at `places` of `version`, when `changes` are its own since then. Each place grows
 * over any change that touches it, and places that then touch become one, so that around every one of them
 * a line is as it was: a change can't be cut in two, and nothing is left beside it for git to trip over.
 */
export function linesAt(version: string, changes: readonly ConflictPlace[], places: readonly Place[]): ConflictPlace[] {
  // The changes have a line between them, so one that touches a grown place touched it before it grew.
  const grown = [...changes, ...places].reduce(joined, places.map(({ from, count }): Place => ({ from, count })));
  const lines = linesOf(version);
  return grown
    .sort((a, b) => gapsOf(a)[0] - gapsOf(b)[0])
    .map((place) => {
      const [first, last] = gapsOf(place);
      let at = first;
      let held = "";
      for (const change of changes.filter((c) => touch(c, place))) {
        const [from, to] = gapsOf(change);
        held += lines.slice(at, from).join("") + change.lines;
        at = to;
      }
      return { ...place, lines: held + lines.slice(at, last).join("") };
    });
}

/** The same places by the lines of the file itself, which `changes` made of the version. `places`: as `linesAt` gives them, so that a change is in one or far from it. */
export function placesInFile(changes: readonly ConflictPlace[], places: readonly Place[]): Place[] {
  const longer = (some: readonly ConflictPlace[]) => some.reduce((sum, change) => sum + linesOf(change.lines).length - change.count, 0);
  return places.map((place) => {
    const [first, last] = gapsOf(place);
    const moved = longer(changes.filter((c) => gapsOf(c)[1] < first));
    return placeAt(first + moved, last + moved + longer(changes.filter((c) => touch(c, place))));
  });
}

/** `places` with those that `other` touches made one with it; unchanged when it touches none. */
function joined(places: readonly Place[], other: Place): Place[] {
  const near = places.filter((place) => touch(place, other));
  if (!near.length) return [...places];
  const gaps = [...near, other].map(gapsOf);
  return [...places.filter((place) => !near.includes(place)), placeAt(Math.min(...gaps.map(([first]) => first)), Math.max(...gaps.map(([, last]) => last)))];
}

/** `version` with each place's lines in place of its own; null when the version has no such place, or a line would run into the next. */
export function withLinesAt(version: string, places: readonly ConflictPlace[]): string | null {
  const lines = linesOf(version);
  let made = "";
  let at = 0;
  for (const place of places) {
    const [first, last] = gapsOf(place);
    if (first < at || last > lines.length) return null;
    made += lines.slice(at, first).join("");
    if (made && !made.endsWith("\n") && place.lines) return null;
    made += place.lines;
    at = last;
  }
  const rest = lines.slice(at).join("");
  if (made && !made.endsWith("\n") && rest) return null;
  return made + rest;
}
