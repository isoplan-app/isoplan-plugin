// An open menu in the footer, as numbered choices the person types (band/numbered-list.ts), a page at a
// time; or, for a change that must be confirmed, the code to type for it. The code is right after
// Isoplan's name, so it is on the screen however few rows the terminal has. Only the footer ever has it:
// the model has no way to read it.

import { numberedPages, type PagePart } from "../../band/numbered-list.js";
import type { MenuScreen } from "../../band/menu-screen.js";
import { isoplanBlue } from "../../band/isoplan-blue.js";
import type { ShownList } from "../thread/shown.js";
import { LABEL_COLUMNS, theirs, together, withLinks, type Piece, type Size } from "./flow.js";

export function listPieces({ screen, page, confirm }: ShownList, { rows, columns }: Size): Piece[] {
  if (confirm) return [{ text: `Type ${confirm.code} to confirm, or 0 to leave it:`, isMust: true }, { text: theirs(confirm.question, Infinity), isMust: true }];
  const pages = numberedPages(screen, { rows, columns, taken: LABEL_COLUMNS });
  const addresses = addressesIn(screen);
  return pages[page % pages.length]!.parts.map((part) => pieceOf(part, addresses));
}

function pieceOf({ kind, text, number }: PagePart, addresses: Set<string>): Piece {
  if (kind === "choice" || kind === "more") {
    const typed = `${number}.`;
    return { text: together(text), elements: [{ type: "text", props: { color: isoplanBlue(null), weight: "bold" }, children: [typed] }, together(text.slice(typed.length))], isMust: true };
  }
  // One that goes on over the next page is no address on this one.
  const elements = withLinks(text);
  const areWhole = elements.every((element) => typeof element === "string" || element.type !== "link" || addresses.has(element.props.href));
  return { text, elements: areWhole ? elements : [text], isMust: true };
}

const addressesIn = ({ title, said, detail, link, field }: MenuScreen) =>
  new Set([title, said?.text, said?.link, ...detail, link, field?.text].flatMap((text) => (text ? withLinks(text) : [])).flatMap((element) => (typeof element !== "string" && element.type === "link" ? [element.props.href] : [])));
