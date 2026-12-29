// A menu's choices as numbers a person types, for an agent that can't show a menu worked with arrows
// (isoplan-app#490: Codex with its approvals off, where the footer shows it):
//
//   Add a repo to Team  0. Back  1. This repo (team/app)  2. Type a repo…
//
// - 0 is always the screen's way out, and so is what 0 means wherever else a number is asked for. The other
//   choices are numbered as they are on the screen, whatever page they are on.
// - A list too long for one page goes on over others, each with as many choices as are readable on it: on a
//   window wide enough whole, and on a narrow one at least by name, which is what is before the first " · ".
//   The number after the last choice turns the page.

import type { MenuItem, MenuScreen } from "./menu-screen.js";
import { textWidth } from "./text-width.js";

/** The way out's. */
export const WAY_OUT_NUMBER = 0;

export interface NumberedChoice {
  number: number;
  /** With its number, such as `1. Take it`. */
  text: string;
}

const numbered = (number: number, label: string): NumberedChoice => ({ number, text: oneLine(`${number}. ${label}`) });

/** The screen's choices with the way out, its last, as 0 and first. */
export function numberedChoices({ items }: Pick<MenuScreen, "items">): NumberedChoice[] {
  return items.map((_, i) => (i ? numbered(i, items[i - 1]!.label) : numbered(WAY_OUT_NUMBER, items.at(-1)!.label)));
}

/** The choice of this number; undefined for none. */
export const choiceOf = <Item extends MenuItem>({ items }: Pick<MenuScreen<Item>, "items">, number: number): Item | undefined => (number === WAY_OUT_NUMBER ? items.at(-1) : items.slice(0, -1)[number - 1]);

/** Which page it is, from 1, and what turns it: after the last comes the first again. */
export const pageText = (at: number, of: number) => `page ${at} of ${of}`;
export const pageTurner = ({ items }: Pick<MenuScreen, "items">, at: number, of: number): NumberedChoice => numbered(items.length, at < of ? "Next" : "First");

/** What a choice is called, and what is said of it after that. */
export function nameAndRest(text: string): [name: string, rest: string] {
  const at = text.indexOf(" · ");
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at)];
}

export interface PageSize {
  /** The rows of choices on a page. */
  rows: number;
  /** A row's columns on a window where each choice is to be whole, and on a narrow one. */
  columns: number;
  narrowColumns: number;
  /** The columns between two choices. */
  gap: number;
}

/** `choices` in pages of rows, each of them as full as it can be. */
export function pagesOf(choices: NumberedChoice[], { rows, columns, narrowColumns, gap }: PageSize): NumberedChoice[][][] {
  const all: NumberedChoice[][] = [];
  let [whole, least] = [Infinity, Infinity];
  for (const choice of choices) {
    const [name, rest] = nameAndRest(choice.text);
    const [width, narrow] = [textWidth(choice.text), textWidth(name) + (rest ? 1 : 0)];
    whole += gap + width;
    least += gap + narrow;
    if (whole <= columns && least <= narrowColumns) all.at(-1)!.push(choice);
    else {
      all.push([choice]);
      [whole, least] = [width, narrow];
    }
  }
  return Array.from({ length: Math.max(1, Math.ceil(all.length / rows)) }, (_, i) => all.slice(i * rows, (i + 1) * rows));
}

// Names and titles come from other people: no line break, control character or change of writing direction of theirs moves the list about.
export const oneLine = (text: string) => text.replace(/[\p{Cc}\s]+/gu, " ").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
