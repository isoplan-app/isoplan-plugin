// Isoplan's part of the footer as one running text: its name, then pieces, the most needed first. Codex
// wraps it to the terminal, of which it says neither the width nor the height, and cuts what is below
// the last row it has for a footer: four at most, one on a terminal ten rows high. So
//
// - what the person must see or press is first, and always there, whole or in fewer words;
// - what else there is comes after it only as far as it fits `size`, the room Isoplan leaves itself on the
//   narrowest window it should read on, so that Codex's own items keep a row there;
// - it reads without colour: two spaces are between any two pieces.

import { BAND_LABEL, isoplanBlue } from "../../band/isoplan-blue.js";
import { oneLine } from "../../band/numbered-list.js";
import { cutTo, textWidth } from "../../band/text-width.js";
import type { Element } from "./ui-tree.js";

export interface Size {
  rows: number;
  columns: number;
}

export interface Piece {
  text: string;
  /** Draws it, where it isn't plain text with its web addresses as links. It must say the same as `text`. */
  elements?: Element[];
  /** Shown whatever room there is, never cut. */
  isMust?: boolean;
  /** What it says where there is no room for `text`. */
  shorter?: string;
  /** Shown as far as there is room, with "…"; without it, it is shown whole or not at all. */
  canBeCut?: boolean;
  /** The start of it that says who and what, which a cut leaves whole: where that has no room either, it isn't shown. */
  keeps?: string;
  /** Goes with the piece before it: shown only where that is. */
  goesWithLast?: boolean;
}

const NO_BREAK = "\u00a0";
/** Between two pieces: two columns, of which none is left over where a row ends in it. */
export const GAP = `${NO_BREAK} `;
/** `text` as one word, so it isn't spread over two rows: a number with what it does. */
export const together = (text: string) => text.replaceAll(" ", NO_BREAK);
/** The columns the name takes before the first piece. */
export const LABEL_COLUMNS = textWidth(BAND_LABEL + GAP);

// Codex's most.
const MAX_ROWS = 4;
// A start of a text shorter than this says too little to be worth its place.
const SHORTEST_START = 16;

/** What someone else wrote, on one line, which it can neither break nor turn round. */
export const theirs = (text: string, columns: number) => cutTo(oneLine(text), columns);

/** `text` with each web address in it as a link that shows the address, as not every terminal lets a person open one. */
export function withLinks(text: string): Element[] {
  return text.split(/(https?:\/\/[^\s"<>]*[^\s"<>.,;:!?)])/).flatMap((part, i): Element[] => (!part ? [] : i % 2 ? [{ type: "link", props: { href: part }, children: [part] }] : [part]));
}

/** The rows `text` takes at this width, broken as Codex breaks it: between words, and inside one only where it is longer than a row. */
export function rowsOf(text: string, columns: number): number {
  let rows = 1;
  let used = 0;
  for (const word of text.split(" ")) {
    const width = textWidth(word);
    const next = used ? used + 1 + width : width;
    if (next <= columns) {
      used = next;
      continue;
    }
    if (used) rows++;
    rows += Math.max(0, Math.ceil(width / columns) - 1);
    used = width % columns || Math.min(width, columns);
  }
  return rows;
}

/** The running text, null with nothing to say, and the pieces that found room in it. */
export function flow(pieces: Piece[], { rows, columns }: Size): { element: Element | null; shown: Piece[] } {
  const shown: Piece[] = [];
  let text = BAND_LABEL;
  const children: Element[] = [{ type: "text", props: { color: isoplanBlue(null), weight: "bold" }, children: [BAND_LABEL] }];
  const fits = (more: string) => rowsOf(text + GAP + more, columns) <= rows;
  let isLastShown = false;
  for (const [i, piece] of pieces.entries()) {
    // One that must be there says it whole while all that must be there after it takes a row more than the room at most.
    const later = pieces.slice(i + 1).filter((other) => other.isMust).map((other) => GAP + (other.shorter ?? other.text)).join("");
    const mustFits = (more: string) => rowsOf(text + GAP + more + later, columns) <= rows + 1;
    const said: string | null = piece.goesWithLast && !isLastShown ? null : whatFits(piece, piece.isMust ? mustFits : fits, !shown.length);
    isLastShown = said !== null;
    if (said === null) continue;
    text += GAP + said;
    // An address that was cut leads nowhere.
    children.push(GAP, ...(said === piece.text ? (piece.elements ?? withLinks(said)) : [said]));
    shown.push(piece);
  }
  return { element: shown.length ? { type: "text", props: { maxLines: MAX_ROWS }, children } : null, shown };
}

function whatFits({ text, shorter, isMust, canBeCut, keeps }: Piece, fits: (said: string) => boolean, isFirst: boolean): string | null {
  if (fits(text)) return text;
  const least = shorter ?? text;
  if (isMust || fits(least)) return least;
  // With the "…" after it.
  return canBeCut ? startThatFits(least, keeps === undefined ? SHORTEST_START : textWidth(keeps) + 1, fits) : isFirst ? least : null;
}

function startThatFits(text: string, shortest: number, fits: (start: string) => boolean): string | null {
  for (let width = textWidth(text) - 1; width >= shortest; width--) {
    const start = cutTo(text, width);
    if (fits(start)) return start;
  }
  return null;
}
