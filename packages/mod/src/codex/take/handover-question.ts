// What `2` and `3` ask of a waiting handover: when to remind of it, and whether to reject it. Both are
// screens of the handover menu's (band/handover-menu.ts). Codex shows one as choices worked with the
// arrow keys; where it shows none (approvals off), the choices are numbered, in the footer
// (`Shown.list`) and in the line under the prompt, and the person's next prompt is the number.

import { handoverScreen, type HandoverMenuItem } from "../../band/handover-menu.js";
import { numberedPages, pageText } from "../../band/numbered-list.js";
import type { ShownList } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { handoverMenuOf } from "./offered.js";

export interface HandoverQuestion {
  asks: string;
  items: HandoverMenuItem[];
  /** As the footer shows it when it is numbered. */
  list: ShownList;
}

/** The question behind the choice `value` of the handover the footer offers; null when that is no longer there. */
export function handoverQuestion(thread: Thread, value: "later" | "reject"): HandoverQuestion | null {
  const menu = handoverMenuOf(thread);
  const choice = menu.shown()?.items.find((item) => item.value === value);
  if (!choice) return null;
  menu.pick(choice);
  const shown = menu.shown();
  if (!shown?.question) return null;
  return { asks: shown.question, items: shown.items, list: { screen: handoverScreen(shown, []), page: 0, confirm: null } };
}

/** All of it as text, for the line under the prompt: these are never more than a few choices. */
export const asText = ({ list }: HandoverQuestion): string => `${pageText(numberedPages(list.screen, { rows: 10, columns: 100 })[0]!)}\nType a number and press Enter.`;
