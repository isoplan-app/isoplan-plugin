// A menu as a numbered list in one message, for a person whose footer isn't Isoplan's: each choice on a
// line of its own, as a message may have as many as it needs. A choice's number is its place on the
// screen, as it is in the footer (band/numbered-list.ts).

import { oneLine } from "../../band/numbered-list.js";
import type { ShownList } from "../thread/shown.js";
import { confirmText, TYPE_A_NUMBER_TEXT, TYPE_OR_NUMBER_TEXT } from "./text.js";

export function listText({ screen: { title, said, detail, link, field, items }, confirm }: Pick<ShownList, "screen" | "confirm">): string {
  if (confirm) return oneLine(confirmText(confirm));
  const notes = [said && [said.text, said.link].filter(Boolean).join(" "), ...detail, link, field?.text];
  return [title, ...notes.filter((note) => !!note), ...items.map(({ label }, i) => `${i + 1}. ${label}`), field ? TYPE_OR_NUMBER_TEXT : TYPE_A_NUMBER_TEXT].map((line) => oneLine(line!)).join("\n");
}
