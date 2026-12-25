// A menu as a numbered list, for an agent that can't show a menu worked with arrows (isoplan-app#490:
// Codex with its approvals off, where the footer shows it): each choice has a number, which the person
// types. A footer has three rows at most, so the choices run on along the rows, and what doesn't fit goes
// on further pages, which 0 turns.
//
//   Add a repo to Team  1. This repo (team/app)  2. Type a repo…  3. Back
//
// - A choice's number is its place on the whole screen, the same on every page and at every size, so one
//   read before the window was resized still means the same.
// - Nothing is left out: a question, an invite's link or a long list runs on over the pages. Only a
//   single choice too long for a whole page is cut short.
// - With several pages, each also has the screen's last choice, its way out, and 0, but where a page is
//   too small to hold them beside anything else.
// - The first page is the one everybody reads, so it has as many choices as fit: for one more, its title is
//   cut short, down to half a row, and the way out and the count of pages are left to the later ones.
// - It reads without colour: the words, numbers and gaps are in the text itself. `kind` says what each
//   part is, for an agent that dims or colours them.

import type { MenuItem, MenuScreen } from "./menu-screen.js";
import { charactersOf, cutTo, textWidth } from "./text-width.js";

export interface PageSize {
  rows: number;
  columns: number;
  /** The columns of the first row already taken, by Isoplan's name before the menu. */
  taken?: number;
}

/** A piece of a row: a title, note or choice too long for its row goes on in the next as another. */
export interface PagePart {
  kind: "title" | "note" | "choice" | "more";
  text: string;
  /** A choice's, or MORE_NUMBER. */
  number?: number;
}

export interface NumberedPage<Item extends MenuItem = MenuItem> {
  rows: PagePart[][];
  /** The same before it is laid out in rows, for a terminal that does that itself. */
  parts: PagePart[];
  /** The choices this page shows, whole. */
  choices: { number: number; item: Item }[];
  /** This page of the `of` there are, from 1. */
  at: number;
  of: number;
}

/** Turns to the next page, and from the last back to the first. */
export const MORE_NUMBER = 0;
export const MORE_LABEL = "More";
/** The least of a long title that the first page gives up a choice for, in columns; whoever shows the list says a longer one whole elsewhere. */
export const shortestTitle = (columns: number) => Math.floor(columns / 2);
/** Between two parts of a row. */
export const PART_GAP = "  ";

/** The page as plain text, a line for each row. */
export const pageText = (page: NumberedPage) => page.rows.map((row) => row.map((part) => part.text).join(PART_GAP)).join("\n");

/** The screen in as many pages as `size` needs: one when it all fits, never none. */
export function numberedPages<Item extends MenuItem>(screen: MenuScreen<Item>, size: PageSize): NumberedPage<Item>[] {
  const columns = Math.max(2, size.columns);
  const fit: Required<PageSize> = { rows: Math.max(1, size.rows), columns, taken: Math.min(size.taken ?? 0, columns - 2) };
  const texts = textsOf(screen);
  const choices = screen.items.map((item, i): PagePart => ({ kind: "choice", number: i + 1, text: oneLine(`${i + 1}. ${item.label}`) }));
  const all = [...texts, ...choices];
  const pages = rowsOf(all, fit) ? [all] : pagesOf(texts, choices, fit);
  return pages.map((parts, i) => {
    const numbers = new Set(parts.flatMap((part) => (part.kind === "choice" ? [part.number!] : [])));
    return { rows: rowsOf(parts, { ...fit, rows: Infinity })!, parts, choices: [...numbers].map((number) => ({ number, item: screen.items[number - 1]! })), at: i + 1, of: pages.length };
  });
}

// The words before the choices: what came of the last pick right after the title, as the person is waiting for it.
function textsOf({ title, said, detail, link, field }: MenuScreen): PagePart[] {
  const notes = [said && [said.text, said.link].filter(Boolean).join(" "), ...detail, link, field?.text];
  return [{ kind: "title", text: oneLine(title) }, ...notes.flatMap((text): PagePart[] => (text ? [{ kind: "note", text: oneLine(text) }] : []))];
}

// Names and titles come from other people: no line break, control character or change of writing direction of theirs moves the list about.
export const oneLine = (text: string) => text.replace(/[\p{Cc}\s]+/gu, " ").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();

function pagesOf(texts: PagePart[], choices: PagePart[], fit: Required<PageSize>): PagePart[][] {
  const pagesSaying = (of: string) => {
    const left = [...texts, ...choices.slice(0, -1)];
    const pages: PagePart[][] = [];
    const add = (wayOut: PagePart[]) => {
      const more: PagePart = { kind: "more", number: MORE_NUMBER, text: `${MORE_NUMBER}. ${MORE_LABEL} (${pages.length + 1}/${of})` };
      pages.push((pages.length ? null : firstPage(left, texts.length, wayOut, more, fit)) ?? nextPage(left, wayOut, more, pages.length ? texts[0]! : null, fit));
    };
    while (left.length) add(choices.slice(-1));
    // Pages too small to have the way out beside the rest: it gets its own.
    if (!pages.flat().some((part) => part.number === choices.length)) {
      left.push(choices.at(-1)!);
      add([]);
    }
    return pages;
  };
  // How many pages there are is known only once they are laid out: first with room for one digit, then for one more each time that was too few.
  for (let digits = 1; ; digits++) {
    const of = String(pagesSaying("9".repeat(digits)).length);
    if (of.length <= digits) return pagesSaying(of);
  }
}

// The first page, with the most of the choices in `left` that fit after its `texts` words: of the ways to have as
// many, the one that leaves out the least, and cuts the title least. Null where none fits, however short the title.
function firstPage(left: PagePart[], texts: number, wayOut: PagePart[], more: PagePart, fit: Required<PageSize>): PagePart[] | null {
  const [title, ...notes] = left.slice(0, texts) as [PagePart, ...PagePart[]];
  const choices = left.slice(texts);
  const whole = textWidth(title.text);
  const least = Math.min(whole, shortestTitle(fit.columns));
  const withTitle = (width: number, count: number, after: PagePart[]) => [{ ...title, text: cutTo(title.text, width) }, ...notes, ...choices.slice(0, count), ...after];
  const fits = (width: number, count: number, after: PagePart[]) => rowsOf(withTitle(width, count, after), fit) !== null;
  let best: { count: number; after: PagePart[] } | null = null;
  for (const after of [[...wayOut, more], [more], [{ ...more, text: `${MORE_NUMBER}. ${MORE_LABEL}` }]]) {
    const count = most(choices.length, (n) => fits(least, n, after));
    if (count > (best?.count ?? 0)) best = { count, after };
  }
  if (!best) return null;
  const { count, after } = best;
  let width = whole;
  while (width > least && !fits(width, count, after)) width--;
  left.splice(0, texts + count);
  return withTitle(width, count, after);
}

// One page's parts, with as much of `left`, taken from its front, as fits beside the way out and 0. A later
// page's choices come after the start of the title. Where a page is so small that nothing would fit, it
// goes without the title, then without the way out.
function nextPage(left: PagePart[], wayOut: PagePart[], more: PagePart, title: PagePart | null, fit: Required<PageSize>): PagePart[] {
  const head = title && left[0]!.kind === "choice" ? [{ ...title, text: cutTo(title.text, Math.floor(fit.columns / 3)) }] : [];
  for (const [before, after] of [[head, [...wayOut, more]], [[], [...wayOut, more]], [[], [more]]] as const) {
    const taken: PagePart[] = [];
    const fits = (part: PagePart) => rowsOf([...before, ...taken, part, ...after], fit) !== null;
    while (left.length && fits(left[0]!)) taken.push(left.shift()!);
    // A title or note goes on over the page, between two words.
    const next = left[0];
    if (next && next.kind !== "choice") {
      const words = next.text.split(" ");
      const n = most(words.length - 1, (n) => fits({ ...next, text: words.slice(0, n).join(" ") }));
      if (n) {
        taken.push({ ...next, text: words.slice(0, n).join(" ") });
        left[0] = { ...next, text: words.slice(n).join(" ") };
      }
    }
    if (taken.length) return [...before, ...taken, ...after];
  }
  // One word, or one choice, longer than a page: the word goes on over the next, the choice is cut short.
  const part = left.shift()!;
  const characters = charactersOf(part.text);
  const start = (n: number) => ({ ...part, text: characters.slice(0, n).join("") + (part.kind === "choice" && n < characters.length ? "…" : "") });
  const longest = (after: PagePart[]) => most(characters.length, (n) => rowsOf([start(n), ...after], fit) !== null);
  // Without 0 too, where not even one character fits beside it.
  const after = longest([more]) ? [more] : [];
  const n = Math.max(1, longest(after));
  if (part.kind !== "choice" && n < characters.length) left.unshift({ ...part, text: characters.slice(n).join("") });
  return [start(n), ...after];
}

// The most of 0 to `max` that `ok` holds for, `ok` holding for every number below one it holds for.
function most(max: number, ok: (n: number) => boolean): number {
  let [low, high] = [0, max];
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ok(mid)) low = mid;
    else high = mid - 1;
  }
  return low;
}

// `parts` one after another along the rows: a choice stays whole on a row where a row can hold it, and
// any other text goes on in the next row at a word. Null when they take more rows than there are.
function rowsOf(parts: readonly PagePart[], { rows: max, columns, taken }: Required<PageSize>): PagePart[][] | null {
  const rows: PagePart[][] = [[]];
  let used = taken;
  const room = () => columns - used - (rows.at(-1)!.length ? PART_GAP.length : 0);
  const nextRow = () => {
    rows.push([]);
    used = 0;
  };
  const put = (part: PagePart) => {
    used = columns - room() + textWidth(part.text);
    rows.at(-1)!.push(part);
  };
  for (const part of parts) {
    const stays = part.kind === "choice" || part.kind === "more";
    if (stays && textWidth(part.text) > room() && textWidth(part.text) <= columns) nextRow();
    const [first, ...others] = linesOf(part.text, room(), columns, stays);
    if (first) put({ ...part, text: first });
    for (const text of others) {
      nextRow();
      put({ ...part, text });
    }
    if (rows.length > max) return null;
  }
  return rows;
}

// `text` in lines, the first of at most `first` columns, empty when its first word doesn't fit there, the others of at most `columns`.
// A word longer than a row runs on over the rows: from where it is with `runsOn`, else, as a link to copy, from the start of one.
function linesOf(text: string, first: number, columns: number, runsOn: boolean): string[] {
  const lines: string[] = [];
  let line = "";
  let room = first;
  const end = () => {
    lines.push(line.trimEnd());
    line = "";
    room = columns;
  };
  for (const word of text.split(" ")) {
    const joined = line ? `${line} ${word}` : word;
    if (textWidth(joined) <= room) line = joined;
    else if (textWidth(word) <= columns) {
      end();
      line = word;
    } else {
      if (!runsOn && (line || room < columns)) end();
      if (line) line += " ";
      let used = textWidth(line);
      for (const c of charactersOf(word)) {
        const width = textWidth(c);
        if (used + width > room) {
          end();
          used = 0;
        }
        line += c;
        used += width;
      }
    }
  }
  end();
  return lines;
}
