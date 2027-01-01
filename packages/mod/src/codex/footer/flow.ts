// Isoplan's part of the footer as one running text, its name and then pieces, the most needed first, with
// the items of Codex's own footer after it. Codex wraps it to the terminal, of which it says neither the
// width nor the height. It has four rows for a footer at most, three while its own hints are under them and
// one on a terminal ten rows high, and ends the last it shows with "…" where there is more. So it is Codex
// that cuts, at the terminal's own edge, and here is only decided what comes first and what gives way:
//
// - What the person must see or press is always there, whole or in fewer words.
// - What else there is follows as far as it fits `size`: the narrowest window it should read on, and one half
//   as wide again, where Codex's own items have the last row for themselves.
// - The last of that may be longer: Codex cuts it at the end of the row before the items.
// - Only what must be seen and is longer than that takes the items' row: on the narrow window alone, or on
//   both, where they run on after it.
// - It reads without colour: two spaces are between any two pieces.

import { BAND_LABEL, isoplanBlue } from "../../band/isoplan-blue.js";
import { oneLine } from "../../band/numbered-list.js";
import { cutTo, textWidth } from "../../band/text-width.js";
import type { Color, Element, UiTree } from "./ui-tree.js";

export interface Size {
  rows: number;
  columns: number;
}

export interface Piece {
  text: string;
  /** Draws it, where it isn't plain text with its web addresses as links. It must say the same as `text`. */
  elements?: Element[];
  /** All of it is in this colour, also where it is shorter or cut. */
  color?: Color;
  /** Shown whatever room there is, and cut only by the end of the last row. */
  isMust?: boolean;
  /** What it says where there is no room for `text`: for what must be seen, not even in the items' row. */
  shorter?: string;
  /** Shown as far as there is room, with "…"; without it, it is shown whole or not at all. */
  canBeCut?: boolean;
  /** The start of it that says who and what, which a cut leaves whole: where that has no room either, it isn't shown. */
  keeps?: string;
}

const NO_BREAK = "\u00a0";
/** Between two pieces: two columns, of which none is left over where a row ends in it. */
export const GAP = `${NO_BREAK} `;
/** `text` as one word, so it isn't spread over two rows: a number with what it does. */
export const together = (text: string) => text.replaceAll(" ", NO_BREAK);
/** Isoplan's, as Codex doesn't say which theme it has. */
export const BLUE = isoplanBlue(null);
/** Isoplan's name, before all else. */
export const LABEL: Element = { type: "text", props: { color: BLUE, weight: "bold" }, children: [BAND_LABEL] };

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

/** The columns of the wider window, on whose last row are Codex's own items. */
export const widerColumns = ({ rows, columns }: Size) => Math.floor((rows * columns) / Math.max(1, rows - 1));
const inText = (texts: string[]) => [BAND_LABEL, ...texts].join(GAP);
const widerRows = (texts: string[], size: Size) => rowsOf(inText(texts), widerColumns(size));
/** Whether `texts`, one after another after Isoplan's name, leave the items their row on the wider window. */
const leavesItemsRow = (texts: string[], size: Size) => widerRows(texts, size) <= Math.max(1, size.rows - 1);
/** Whether they do, and are whole on the narrow one. */
export const fits = (texts: string[], size: Size) => leavesItemsRow(texts, size) && rowsOf(inText(texts), size.columns) <= size.rows;

/** The whole footer, and the pieces that found room in it. `items`: Codex's own, one text. */
export function flow(pieces: Piece[], items: Element[], size: Size): { tree: UiTree; shown: Piece[] } {
  const shown: Piece[] = [];
  const texts: string[] = [];
  const children: Element[] = [LABEL];
  /** With it the last piece is longer than the room, and Codex cuts it after so many rows. */
  let cutAfter: number | null = null;
  for (const [i, piece] of pieces.entries()) {
    const later = pieces.slice(i + 1).filter((other) => other.isMust).map((other) => other.shorter ?? other.text);
    const hasRoom = (text: string) => (piece.isMust ? widerRows([...texts, text, ...later], size) <= size.rows : fits([...texts, text, ...later], size));
    const said = whatFits(piece, hasRoom, { isFirst: !shown.length, isLast: !later.length });
    if (said === null) continue;
    // Its start is to be read on the narrowest window too, whatever comes before it.
    if (piece.canBeCut && !hasRoom(said) && !piece.isMust) cutAfter = Math.max(size.rows - 1, rowsOf(inText([...texts, startOf(piece)]), size.columns));
    texts.push(said);
    // An address that was cut leads nowhere.
    const drawn = said === piece.text ? (piece.elements ?? withLinks(said)) : [said];
    children.push(GAP, ...(piece.color ? [{ type: "text" as const, props: { color: piece.color }, children: drawn }] : drawn));
    shown.push(piece);
    if (cutAfter !== null) break;
  }
  if (!shown.length) return { tree: rowOf(items.length ? [textOf(items)] : []), shown };
  if (cutAfter === null && !leavesItemsRow(texts, size)) return { tree: textOf([...children, ...(items.length ? [GAP, ...items.map(parted)] : [])]), shown };
  return { tree: rowOf([textOf(children, cutAfter ?? MAX_ROWS), ...(items.length ? [textOf(items)] : [])]), shown };
}

// With its most rows said, Codex breaks a word longer than a row, such as an address, where it would cut it.
const textOf = (children: Element[], maxLines = MAX_ROWS): Element => ({ type: "text", props: { maxLines }, children });
// The items go to a row of their own where there isn't room for all of them after the text.
const rowOf = (children: Element[]): UiTree => ({ type: "row", props: { gap: 2, rowGap: 0, wrap: "wrap" }, children });

/** Free to break at its spaces: in the middle of a row a name kept whole breaks at its hyphen, "GPT-" and "6 Sol". */
const parted = (item: Element): Element => (typeof item === "string" ? item.replaceAll(NO_BREAK, " ") : "children" in item ? { ...item, children: item.children.map(parted) } : item);

const startOf = ({ text, keeps }: Piece) => keeps ?? cutTo(text, SHORTEST_START);

function whatFits(piece: Piece, hasRoom: (said: string) => boolean, { isFirst, isLast }: { isFirst: boolean; isLast: boolean }): string | null {
  const { text, shorter, isMust, canBeCut } = piece;
  if (hasRoom(text)) return text;
  const least = shorter ?? text;
  if (isMust || hasRoom(least)) return least;
  if (!canBeCut) return isFirst ? least : null;
  if (!hasRoom(startOf(piece))) return null;
  return isLast ? text : startThatFits(least, textWidth(startOf(piece)), hasRoom);
}

function startThatFits(text: string, shortest: number, hasRoom: (start: string) => boolean): string {
  let width = textWidth(text) - 1;
  while (width > shortest && !hasRoom(cutTo(text, width))) width--;
  return cutTo(text, width);
}
