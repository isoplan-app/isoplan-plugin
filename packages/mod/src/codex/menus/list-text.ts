// A menu as a numbered list in one message, for a person whose footer isn't Isoplan's: each choice on a
// line of its own, as a message may have as many as it needs, and numbered as in the footer
// (band/numbered-list.ts). All but its title are indented, as lines that go with it (hook-tool/hook-answer.ts).

import { numberedChoices, oneLine } from "../../band/numbered-list.js";
import type { ShownList } from "../thread/shown.js";
import { confirmText, TYPE_A_NUMBER_TEXT, TYPE_OR_NUMBER_TEXT } from "./text.js";

export function listText({ screen, confirm }: Pick<ShownList, "screen" | "confirm">): string {
  if (confirm) return oneLine(confirmText(confirm));
  const { title, said, detail, link, field } = screen;
  const [wayOut, ...choices] = numberedChoices(screen);
  const notes = [said && [said.text, said.link].filter(Boolean).join(" "), ...detail, link, field?.text];
  return [title, ...notes.filter((note) => !!note), ...[...choices, wayOut!].map(({ text }) => text), field ? TYPE_OR_NUMBER_TEXT : TYPE_A_NUMBER_TEXT].map((line) => oneLine(line!)).join("\n  ");
}
