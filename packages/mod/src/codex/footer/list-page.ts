// An open menu in the footer, as numbered choices the person types (band/numbered-list.ts); or, for a
// change that must be confirmed, the code to type for it. The code is right after Isoplan's name, so it is
// on the screen however few rows the terminal has. Only the footer ever has it: the model has no way to
// read it.
//
// What fits on one page is one running text, as the rest of the footer is. A longer list has a page's rows
// to itself: what list it is, the way out and what turns the page on the first, with Codex's own items,
// and the choices under it, which Codex cuts after their names where the window is narrow.

import { nameAndRest, numberedChoices, pagesOf, pageText, pageTurner, type NumberedChoice } from "../../band/numbered-list.js";
import type { MenuScreen } from "../../band/menu-screen.js";
import { cutTo, textWidth } from "../../band/text-width.js";
import { BAND_LABEL, isoplanBlue } from "../../band/isoplan-blue.js";
import type { ShownList } from "../thread/shown.js";
import { fits, flow, LABEL, theirs, together, widerColumns, withLinks, type Piece, type Size } from "./flow.js";
import type { Element, UiTree } from "./ui-tree.js";

const GAP = 2;
// A title says what list it is in no fewer columns; whoever shows the list says a longer one whole elsewhere.
const SHORTEST_TITLE = 24;

export interface ListLaidOut {
  /** The words before the choices: the menu's title, or as much of it as there is room for, what is to be typed, and with room for it what else the screen says. */
  words: string[];
  /** The choices but the way out, a page's rows at a time; one page has none and is all one text. */
  pages: NumberedChoice[][][] | null;
}

export function layOut(screen: MenuScreen, size: Size): ListLaidOut {
  const choices = numberedChoices(screen);
  const title = theirs(screen.title, Infinity);
  const { said, detail, link, field } = screen;
  const typed = field ? [theirs(field.text, Infinity)] : [];
  const notes = [said && [said.text, said.link].filter(Boolean).join(" "), ...detail, link].flatMap((note) => (note ? [theirs(note, Infinity)] : []));
  const isOnePage = (words: string[]) => fits([...words, ...choices.map(({ text }) => together(text))], size);
  if (isOnePage([title, ...notes, ...typed])) return { words: [title, ...notes, ...typed], pages: null };
  for (let width = textWidth(title); width >= Math.min(textWidth(title), SHORTEST_TITLE); width--) {
    const words = [cutTo(title, width), ...typed];
    if (isOnePage(words)) return { words, pages: null };
  }
  return { words: [title], pages: pagesOf(choices.slice(1), { rows: Math.max(1, size.rows - 1), columns: widerColumns(size), narrowColumns: size.columns, gap: GAP }) };
}

/** How many pages the footer has for it. */
export const listPages = (screen: MenuScreen, size: Size) => layOut(screen, size).pages?.length ?? 1;

/** After the title of a list that isn't one text: the way out, and page `at` of `of` with what turns it. */
const besideTitle = (screen: MenuScreen, at: number, of: number) => [numberedChoices(screen)[0]!.text, ...(of > 1 ? [pageText(at, of), pageTurner(screen, at, of).text] : [])];

/** Whether its title is whole on every window: a list of pages shares the title's row with the way out and what turns the page. */
export function showsWholeTitle(screen: MenuScreen, size: Size): boolean {
  const { words, pages } = layOut(screen, size);
  const title = theirs(screen.title, Infinity);
  if (!pages) return words[0] === title;
  const beside = besideTitle(screen, pages.length, pages.length).reduce((sum, text) => sum + GAP + textWidth(text), textWidth(BAND_LABEL) + GAP);
  return textWidth(title) <= size.columns - beside;
}

/** The footer while `list` is open; `items`: Codex's own. */
export function drawList({ screen, page, confirm }: ShownList, items: Element[], size: Size): UiTree {
  if (confirm) return flow([{ text: `Type ${confirm.code} to confirm, or 0 to go back:`, isMust: true }, { text: theirs(confirm.question, Infinity), isMust: true }], items, size).tree;
  const { words, pages } = layOut(screen, size);
  if (!pages) return flow([...words.map((text): Piece => ({ text, elements: withLinks(text), isMust: true })), ...numberedChoices(screen).map((choice): Piece => ({ text: together(choice.text), elements: choiceIn(choice.text), isMust: true }))], items, size).tree;
  const at = page % pages.length;
  const row = (children: Element[], gap = GAP): Element => ({ type: "row", props: { gap }, children });
  const cut = (children: Element[]): Element => ({ type: "text", props: { maxLines: 1 }, children });
  const whole = (children: Element[]): Element => ({ type: "text", children });
  return {
    type: "col",
    props: { gap: 0 },
    children: [
      // The items' own space before them goes with them on a narrow window, where the title needs the column.
      row([row([LABEL, cut(words), ...besideTitle(screen, at + 1, pages.length).map((text) => whole(choiceIn(text)))]), ...(items.length ? [cut([together(" "), ...items])] : [])], 1),
      ...pages[at]!.map((choices) =>
        row(
          choices.map(({ text }) => {
            const [name, rest] = nameAndRest(text);
            // A row with no room for more than its name has it alone, and Codex cuts it.
            if (!rest || textWidth(name) >= size.columns) return choices.length > 1 ? whole(choiceIn(text)) : cut(choiceIn(text));
            return row([whole(choiceIn(name)), cut([together(rest)])], 0);
          }),
        ),
      ),
    ],
  };
}

/** A choice, never parted and its number as Isoplan's own; or other words, as they are. */
function choiceIn(text: string): Element[] {
  const [number] = text.split(" ", 1) as [string];
  if (!/^\d+\.$/.test(number)) return [together(text)];
  return [{ type: "text", props: { color: isoplanBlue(null), weight: "bold" }, children: [number] }, together(text.slice(number.length))];
}
